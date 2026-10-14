const {indiaDay,plans}=require("./billing");

function isPlatformOwner(user,env=process.env) {
  return Boolean(user?.id && (env.PLATFORM_OWNER_IDS || "").split(",").map(id=>id.trim()).filter(Boolean).includes(user.id));
}

function ownerStatistics(db,user,{env=process.env,now=Date.now()}={}) {
  if(!isPlatformOwner(user,env))throw Object.assign(new Error("Platform owner access required."),{status:403});
  const count=(sql,...args)=>db.prepare(sql).get(...args).total;
  const today=indiaDay(now);
  const dates=Array.from({length:14},(_,index)=>indiaDay(now-(13-index)*86400000));
  db.exec("BEGIN");
  try {
    const accounts={
      customers:count("SELECT COUNT(*) total FROM users WHERE role='customer' AND disabled=0"),
      businesses:count("SELECT COUNT(*) total FROM users WHERE role='business' AND business_owner_id IS NULL AND disabled=0"),
      employees:count("SELECT COUNT(*) total FROM users WHERE business_owner_id IS NOT NULL AND disabled=0"),
      profiles:count("SELECT COUNT(*) total FROM customers"),
      resumes:count("SELECT COUNT(*) total FROM resume_versions")
    };
    const subscriptions={activeCustomers:count("SELECT COUNT(DISTINCT user_id) total FROM billing_subscriptions WHERE paid_until>?",now),
      plans:plans.map(plan=>({key:plan.key,name:plan.name,active:count("SELECT COUNT(DISTINCT user_id) total FROM billing_subscriptions WHERE plan_key=? AND paid_until>?",plan.key,now)}))};
    const payments=db.prepare(`SELECT s.plan_key,COUNT(*) total,SUM(CASE WHEN r.payment_id IS NOT NULL THEN 1 ELSE 0 END) revoked
      FROM billing_payments p JOIN billing_subscriptions s ON s.id=p.subscription_id
      LEFT JOIN billing_revocations r ON r.payment_id=p.id GROUP BY s.plan_key`).all();
    const money=payments.reduce((total,row)=>{
      const amount=plans.find(plan=>plan.key===row.plan_key)?.amount || 0;
      total.captured+=row.total*amount;total.revoked+=row.revoked*amount;total.payments+=row.total;return total;
    },{captured:0,revoked:0,payments:0});
    const usage=db.prepare("SELECT day,SUM(used) total FROM search_daily_usage WHERE day>=? AND day<=? GROUP BY day").all(dates[0],today);
    const searches=dates.map(day=>({day,total:usage.find(row=>row.day===day)?.total || 0}));
    const activity={saved:count("SELECT COUNT(*) total FROM customer_job_records WHERE saved=1"),
      viewed:count("SELECT COUNT(*) total FROM customer_job_records WHERE viewed=1"),
      applied:count("SELECT COUNT(*) total FROM customer_job_records WHERE status='applied'"),
      cachedAssessments:count("SELECT COUNT(*) total FROM job_assessment_cache")};
    db.exec("COMMIT");
    return {ok:true,generatedAt:now,timeZone:"Asia/Kolkata",accounts,subscriptions,money,searches,activity,
      paymentMode:env.RAZORPAY_KEY_ID?.startsWith("rzp_test_")?"test":env.RAZORPAY_KEY_ID?"live":"unconfigured"};
  } catch(error) {db.exec("ROLLBACK");throw error;}
}
module.exports={isPlatformOwner,ownerStatistics};
