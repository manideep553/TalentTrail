class AIQueue {
  constructor({concurrency=1, maxPending=32, waitMs=30000} = {}) {
    if (![concurrency,maxPending,waitMs].every(value=>Number.isInteger(value) && value > 0)) throw new Error("Invalid AI queue configuration.");
    Object.assign(this,{concurrency,maxPending,waitMs,active:0,pending:[],inflight:new Map(),closed:false});
  }
  run(task, {key=""} = {}) {
    if (this.closed) return Promise.reject(Object.assign(new Error("AI service is shutting down."),{status:503}));
    if (key && this.inflight.has(key)) return this.inflight.get(key);
    if (this.active >= this.concurrency && this.pending.length >= this.maxPending) return Promise.reject(Object.assign(new Error("AI review queue is full. Try again shortly."),{status:429}));
    const promise = new Promise((resolve,reject)=>{
      const entry={task,resolve,reject,timer:null};
      if (this.active < this.concurrency) this.start(entry);
      else {
        this.pending.push(entry);
        entry.timer=setTimeout(()=>{
          this.pending=this.pending.filter(item=>item!==entry);
          reject(Object.assign(new Error("AI review queue timed out. Try again shortly."),{status:429}));
        },this.waitMs);
      }
    });
    if (key) {
      this.inflight.set(key,promise);
      const clean=()=>this.inflight.delete(key);
      promise.then(clean,clean);
    }
    return promise;
  }
  start(entry) {
    clearTimeout(entry.timer);
    this.active++;
    Promise.resolve().then(entry.task).then(entry.resolve,entry.reject).finally(()=>{
      this.active--;
      if (!this.closed && this.pending.length) this.start(this.pending.shift());
    });
  }
  close() {
    this.closed=true;
    for(const entry of this.pending.splice(0)) {clearTimeout(entry.timer);entry.reject(Object.assign(new Error("AI service is shutting down."),{status:503}));}
  }
}
module.exports = {AIQueue};
