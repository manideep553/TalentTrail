const {DatabaseSync}=require("node:sqlite");
const {createHmac,timingSafeEqual,randomUUID,createHash}=require("node:crypto");
const path=require("node:path");
const {readRawBody}=require("./security");
const plans=[{key:"starter",name:"Starter",amount:10000,daily:2,env:"RAZORPAY_PLAN_STARTER"},{key:"plus",name:"Plus",amount:50000,daily:12,env:"RAZORPAY_PLAN_PLUS"}];
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
function indiaDay(now) {
  const parts=new Intl.DateTimeFormat("en",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date(now));
  const get=type=>parts.find(part=>part.type===type).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}
function validSignature(raw,signature,secret) {
  if(!secret || typeof signature!=="string" || !/^[a-f0-9]{64}$/i.test(signature))return false;
  return timingSafeEqual(createHmac("sha256",secret).update(raw).digest(),Buffer.from(signature,"hex"));
}
function checkoutUrl(value) {
  try {const url=new URL(value);return url.protocol==="https:" && ["rzp.io","razorpay.com"].includes(url.hostname) && !url.username && !url.password ? url.href : "";}catch{return "";}
}
function createBilling({directory,env=process.env,fetchImpl=fetch,now=Date.now}) {
  if(env.NODE_ENV==="production" && env.BILLING_ENFORCED==="0")throw new Error("Customer billing cannot be disabled in production.");
  const enforced=env.BILLING_ENFORCED!=="0";
  const db=new DatabaseSync(path.join(directory,"accounts.sqlite"));
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS billing_subscriptions(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),plan_key TEXT NOT NULL,plan_id TEXT NOT NULL,status TEXT NOT NULL,checkout_url TEXT NOT NULL,paid_until INTEGER NOT NULL DEFAULT 0,last_payment TEXT,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS billing_by_user ON billing_subscriptions(user_id,created_at DESC);
    CREATE TABLE IF NOT EXISTS billing_events(id TEXT PRIMARY KEY,received_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS billing_payments(id TEXT PRIMARY KEY,subscription_id TEXT NOT NULL REFERENCES billing_subscriptions(id),period_end INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS billing_revocations(payment_id TEXT PRIMARY KEY,created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS search_daily_usage(user_id TEXT NOT NULL REFERENCES users(id),day TEXT NOT NULL,used INTEGER NOT NULL,PRIMARY KEY(user_id,day));
    CREATE TABLE IF NOT EXISTS search_reservations(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),day TEXT NOT NULL,state TEXT NOT NULL,created_at INTEGER NOT NULL);
  `);
  const locks=new Set();
  const configured=()=>Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET && env.RAZORPAY_WEBHOOK_SECRET && plans.every(plan=>env[plan.env]));
  const current=userId=>db.prepare("SELECT * FROM billing_subscriptions WHERE user_id=? ORDER BY (paid_until>?) DESC,created_at DESC,rowid DESC LIMIT 1").get(userId,now());
  const customer=user=>{if(user.role!=="customer")fail(403,"Customer plans only. Business billing will be added separately.");};
  async function provider(route,method="GET",body) {
    if(!configured())fail(503,"Payments are not configured yet. Please contact support.");
    let response;
    try {response=await fetchImpl(`https://api.razorpay.com/v1${route}`,{method,redirect:"error",signal:AbortSignal.timeout(15000),headers:{Authorization:`Basic ${Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString("base64")}`,"Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});}
    catch{fail(502,"Payment provider could not be reached. Retry shortly.");}
    if(!response.ok)fail(502,"Payment provider rejected the request. Please contact support.");
    try{return await response.json();}catch{fail(502,"Payment provider returned an invalid response.");}
  }
  function status(user) {
    customer(user);
    const subscription=current(user.id);
    const paid=Boolean(subscription && subscription.paid_until>now());
    const plan=paid ? plans.find(plan=>plan.key===subscription.plan_key) : null;
    const used=db.prepare("SELECT used FROM search_daily_usage WHERE user_id=? AND day=?").get(user.id,indiaDay(now()))?.used || 0;
    return {ok:true,configured:configured(),testMode:Boolean(env.RAZORPAY_KEY_ID?.startsWith("rzp_test_")),enforced,plans:plans.map(({key,name,amount,daily})=>({key,name,amount,currency:"INR",daily})),
      subscription:subscription ? {id:subscription.id,planKey:subscription.plan_key,status:subscription.status,paidUntil:subscription.paid_until,checkoutUrl:["created","authenticated"].includes(subscription.status)?subscription.checkout_url:""} : null,
      usage:{day:indiaDay(now()),timeZone:"Asia/Kolkata",used,limit:plan?.daily || 0,remaining:Math.max(0,(plan?.daily || 0)-used)},active:paid};
  }
  async function checkout(user,planKey) {
    customer(user);
    if(locks.has(user.id))fail(409,"A billing request is already in progress.");
    locks.add(user.id);
    try {
      const plan=plans.find(plan=>plan.key===planKey);
      if(!plan)fail(400,"Choose a valid customer plan.");
      const old=current(user.id);
      if(old?.paid_until>now())fail(409,"A paid plan is already active. Cancel renewal and wait for expiry before changing plans.");
      const pending=db.prepare("SELECT * FROM billing_subscriptions WHERE user_id=? AND status NOT IN ('cancelled','completed','expired') ORDER BY created_at DESC LIMIT 1").get(user.id);
      if(pending) {
        if(pending.plan_key===planKey && ["created","authenticated"].includes(pending.status))return {ok:true,checkoutUrl:pending.checkout_url};
        fail(409,"Cancel the existing subscription before starting another.");
      }
      const id=env[plan.env];
      if(!/^plan_[a-zA-Z0-9]+$/.test(id || ""))fail(503,"Payment plan is not configured.");
      const remotePlan=await provider(`/plans/${id}`);
      if(remotePlan.id!==id || remotePlan.period!=="monthly" || remotePlan.interval!==1 || remotePlan.item?.amount!==plan.amount || remotePlan.item?.currency!=="INR")fail(503,"Configured payment plan does not match the advertised monthly price.");
      const subscription=await provider("/subscriptions","POST",{plan_id:id,total_count:12,quantity:1,customer_notify:false,notes:{talenttrail_user:user.id,plan:plan.key}});
      const url=checkoutUrl(subscription.short_url);
      if(!/^sub_[a-zA-Z0-9]+$/.test(subscription.id || "") || subscription.plan_id!==id || !url || subscription.status!=="created")fail(502,"Payment provider returned an invalid subscription.");
      db.prepare("INSERT INTO billing_subscriptions(id,user_id,plan_key,plan_id,status,checkout_url,created_at) VALUES(?,?,?,?,?,?,?)").run(subscription.id,user.id,plan.key,id,"created",url,now());
      return {ok:true,checkoutUrl:url};
    }finally{locks.delete(user.id);}
  }
  async function cancel(user) {
    customer(user);
    if(locks.has(user.id))fail(409,"A billing request is already in progress.");
    locks.add(user.id);
    try {
      const subscription=current(user.id);
      if(!subscription)fail(404,"No subscription found.");
      if(["cancel_scheduled","cancelled","completed","expired"].includes(subscription.status))return status(user);
      const result=await provider(`/subscriptions/${subscription.id}/cancel`,"POST",{cancel_at_cycle_end:subscription.paid_until>now()?1:0});
      if(result.id!==subscription.id)fail(502,"Payment provider returned an invalid cancellation.");
      db.prepare("UPDATE billing_subscriptions SET status=? WHERE id=?").run(subscription.paid_until>now()?"cancel_scheduled":"cancelled",subscription.id);
      return status(user);
    }finally{locks.delete(user.id);}
  }
  async function cancelForRemoval(userId) {
    if(locks.has(userId))fail(409,"A billing request is already in progress.");
    locks.add(userId);
    try {
      const subscriptions=db.prepare("SELECT * FROM billing_subscriptions WHERE user_id=? AND status NOT IN ('cancel_scheduled','cancelled','completed','expired')").all(userId);
      for(const subscription of subscriptions) {
        const result=await provider(`/subscriptions/${subscription.id}/cancel`,"POST",{cancel_at_cycle_end:0});
        if(result.id!==subscription.id)fail(502,"Payment provider returned an invalid cancellation. Account access has not been removed.");
        db.prepare("UPDATE billing_subscriptions SET status='cancelled' WHERE id=?").run(subscription.id);
      }
    }finally{locks.delete(userId);}
  }
  function reserve(user) {
    if(user.role!=="customer" || !enforced)return null;
    db.exec("BEGIN IMMEDIATE");
    try {
      const subscription=current(user.id);
      const plan=subscription?.paid_until>now()?plans.find(plan=>plan.key===subscription.plan_key):null;
      if(!plan)fail(402,"An active customer subscription is required. Open Plans & billing.");
      const day=indiaDay(now());
      const used=db.prepare("SELECT used FROM search_daily_usage WHERE user_id=? AND day=?").get(user.id,day)?.used || 0;
      if(used>=plan.daily)fail(429,"Daily search limit reached. It resets at midnight India time.");
      const id=randomUUID();
      db.prepare("INSERT INTO search_daily_usage VALUES(?,?,1) ON CONFLICT(user_id,day) DO UPDATE SET used=used+1").run(user.id,day);
      db.prepare("INSERT INTO search_reservations VALUES(?,?,?,'reserved',?)").run(id,user.id,day,now());
      db.exec("COMMIT");return id;
    }catch(error){db.exec("ROLLBACK");throw error;}
  }
  function finish(id,success) {
    if(!id)return;
    db.exec("BEGIN IMMEDIATE");
    try {
      const row=db.prepare("SELECT * FROM search_reservations WHERE id=? AND state='reserved'").get(id);
      if(row) {
        if(!success)db.prepare("UPDATE search_daily_usage SET used=MAX(0,used-1) WHERE user_id=? AND day=?").run(row.user_id,row.day);
        db.prepare("UPDATE search_reservations SET state=? WHERE id=?").run(success?"completed":"released",id);
      }
      db.exec("COMMIT");
    }catch(error){db.exec("ROLLBACK");throw error;}
  }
  function processWebhook(raw,signature,eventId="") {
    if(!validSignature(raw,signature,env.RAZORPAY_WEBHOOK_SECRET))fail(400,"Invalid payment webhook signature.");
    let event;
    try{event=JSON.parse(raw.toString("utf8"));}catch{fail(400,"Invalid payment webhook.");}
    if(!event || typeof event!=="object" || Array.isArray(event) || typeof event.event!=="string")fail(400,"Invalid payment webhook.");
    const id=createHash("sha256").update(raw).digest("hex");
    db.exec("BEGIN IMMEDIATE");
    try {
      if(db.prepare("SELECT id FROM billing_events WHERE id=?").get(id)){db.exec("COMMIT");return {ok:true};}
      const sub=event.payload?.subscription?.entity;
      const payment=event.payload?.payment?.entity;
      const stored=sub?.id?db.prepare("SELECT * FROM billing_subscriptions WHERE id=?").get(sub.id):null;
      if(event.event==="subscription.charged" && stored) {
        const plan=plans.find(plan=>plan.key===stored.plan_key);
        if(sub.plan_id!==stored.plan_id || !payment?.id || payment.status!=="captured" || payment.currency!=="INR" || payment.amount!==plan.amount || sub.quantity!==1 || !Number.isSafeInteger(sub.current_start) || !Number.isSafeInteger(sub.current_end) || sub.current_end<=sub.current_start)fail(400,"Payment does not match the subscribed plan.");
        const end=sub.current_end*1000;
        const inserted=db.prepare("INSERT OR IGNORE INTO billing_payments VALUES(?,?,?)").run(payment.id,stored.id,end);
        if(inserted.changes && end>stored.paid_until && !db.prepare("SELECT payment_id FROM billing_revocations WHERE payment_id=?").get(payment.id))db.prepare("UPDATE billing_subscriptions SET paid_until=?,last_payment=?,status=? WHERE id=?").run(end,payment.id,["cancel_scheduled","cancelled","completed"].includes(stored.status)?stored.status:"active",stored.id);
      } else if(stored && ["subscription.cancelled","subscription.completed","subscription.expired","subscription.halted","subscription.paused","subscription.pending"].includes(event.event)) {
        const nextStatus=event.event.split(".")[1];
        if(!["cancel_scheduled","cancelled","completed","expired"].includes(stored.status) || ["cancelled","completed","expired"].includes(nextStatus))db.prepare("UPDATE billing_subscriptions SET status=? WHERE id=?").run(nextStatus,stored.id);
      } else if(event.event==="payment.refunded" && payment?.id && payment.refund_status==="full") {
        db.prepare("INSERT OR IGNORE INTO billing_revocations VALUES(?,?)").run(payment.id,now());
        db.prepare("UPDATE billing_subscriptions SET paid_until=MIN(paid_until,?),status='refunded' WHERE last_payment=?").run(now(),payment.id);
      } else if(event.event==="payment.dispute.created" && event.payload?.dispute?.entity?.payment_id) {
        db.prepare("INSERT OR IGNORE INTO billing_revocations VALUES(?,?)").run(event.payload.dispute.entity.payment_id,now());
        db.prepare("UPDATE billing_subscriptions SET paid_until=MIN(paid_until,?),status='disputed' WHERE last_payment=?").run(now(),event.payload.dispute.entity.payment_id);
      }
      db.prepare("INSERT INTO billing_events VALUES(?,?)").run(id,now());
      db.exec("COMMIT");return {ok:true};
    }catch(error){db.exec("ROLLBACK");throw error;}
  }
  async function webhook(request,response,sendJson) {
    try {
      if(!env.RAZORPAY_WEBHOOK_SECRET)fail(503,"Payment webhooks are not configured.");
      const raw=await readRawBody(request,700000);
      sendJson(response,200,processWebhook(raw,request.headers["x-razorpay-signature"],String(request.headers["x-razorpay-event-id"] || "").slice(0,200)));
    }catch(error){sendJson(response,error.status || 500,{ok:false,error:error.status?error.message:"Payment webhook could not be processed."});}
  }
  return {status,checkout,cancel,cancelForRemoval,reserve,finish,processWebhook,webhook,close:()=>db.close()};
}
module.exports={createBilling,indiaDay,validSignature,plans};
