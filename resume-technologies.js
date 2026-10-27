(function(root) {
  const tech=typeof module!=="undefined" && module.exports ? require("./technology-input") : root.technologyInput;
  const list=value=>tech.terms(value);
  const fail=message=>Object.assign(new Error(message),{status:400});
  const uncertain=/(?:^|[^\w-])(?:learning|learn|familiar|exposure|aspiring|planning|interested|seeking|basic)\b/i;
  const deniedUsage=/\b(?:never|not)\s+(?:used|using|worked|built|developed)|\bno\s+(?:experience|knowledge|familiarity)/i;
  const withoutTechnology=(text,name)=>[...text.matchAll(/\bwithout\s+([^,;!?\n]{0,100})/gi)].some(match=>tech.mentions(match[1],name));
  const unique=values=>[...new Map(values.map(name=>[tech.key(name),name])).values()];
  function postingTechnologies(job) {
    const text=`${job.title || ""}\n${job.roleDetails || ""}`;
    return unique([
      ...(job.postingTechnologies || []).map(item=>item.name),
      ...tech.detect(text),
      ...(job.assessment?.technologyChecks || []).map(item=>item.name).filter(name=>tech.mentions(text,name))
    ].filter(name=>typeof name==="string" && name.trim() && name.length<=100).map(name=>name.trim())).slice(0,64);
  }
  function workEvidence(profile,name) {
    return (profile.experiences || []).flatMap((item,index)=>String(item.details || "").split(/\n+|(?<=[.!?])\s+/)
      .filter(line=>line.length<=1000 && tech.mentions(line,name) && !uncertain.test(line) && !deniedUsage.test(line) && !withoutTechnology(line,name))
      .map(evidence=>({experienceIndex:index,evidence:evidence.trim(),label:[item.title,item.company].filter(Boolean).join(" at ")})));
  }
  function positiveEvidence(text,name) {
    return String(text || "").split(/\n+|(?<=[.!?])\s+/).map(line=>line.trim()).find(line=>
      tech.mentions(line,name) && !uncertain.test(line) && !deniedUsage.test(line) && !withoutTechnology(line,name)) || "";
  }
  function supportingEvidence(profile,name,options={}) {
    const work=workEvidence(profile,name)[0];
    if(work)return {...work,section:"experience"};
    for(const [section,text] of [["summary",options.pdfSummary || profile.summary],["summary",profile.experienceSummary],["technologies",profile.technologies],["technologies",profile.skills]]) {
      const evidence=positiveEvidence(text,name);
      if(evidence)return {experienceIndex:null,section,evidence};
    }
    return null;
  }
  function automaticPlacements(profile,job,options={}) {
    return postingTechnologies(job).flatMap((technology,index)=>{
      const source=supportingEvidence(profile,technology,options);
      if(!source)return [];
      const structured=(job.postingTechnologies || []).find(item=>tech.key(item.name)===tech.key(technology));
      return [{technology,...source,importance:structured?.strength==="required" ? "required" : "relevant",order:index}];
    }).sort((a,b)=>Number(b.importance==="required")-Number(a.importance==="required") || a.order-b.order)
      .map(({order,...placement})=>placement);
  }
  function prioritize(value,placements) {
    const order=new Map(placements.map((item,index)=>[tech.key(item.technology),index]));
    return list(value).sort((a,b)=>(order.get(tech.key(a)) ?? order.size)-(order.get(tech.key(b)) ?? order.size)).join(", ");
  }
  function review(profile,job) {
    const listed=new Set(list(profile.technologies).map(tech.key));
    return postingTechnologies(job).map(name=>({name,key:tech.key(name),listed:listed.has(tech.key(name)),work:workEvidence(profile,name),
      mentioned:[profile.summary,profile.skills,profile.experienceSummary].some(text=>tech.mentions(text,name))}));
  }
  function confirmUses(profile,input=[],job) {
    if(!Array.isArray(input) || input.length>64)throw fail("Choose up to 64 technology confirmations.");
    const available=job ? new Map(postingTechnologies(job).map(name=>[tech.key(name),name])) : null;
    const seen=new Set();
    return input.map(item=>{
      if(!item || typeof item!=="object" || Array.isArray(item) || item.confirmed!==true || typeof item.technology!=="string" || !item.technology.trim() || item.technology.length>100 || /[\r\n\x00-\x1f]/.test(item.technology))throw fail("Confirm each technology before adding it.");
      const key=tech.key(item.technology),name=available?.get(key) || item.technology.trim();
      if(!key || seen.has(key) || (available && !available.has(key)))throw fail("Choose distinct technologies from this posting.");
      seen.add(key);
      const index=item.experienceIndex;
      if(index!==null && (!Number.isInteger(index) || !profile.experiences?.[index]))throw fail(`Choose where you used ${name}.`);
      const evidence=typeof item.evidence==="string" ? item.evidence.trim() : "";
      const original=index===null ? "" : profile.experiences[index].details || "";
      const existing=evidence.length>=8 && original.includes(evidence);
      if(evidence.length<(existing ? 8 : 15) || evidence.length>1000 || !tech.mentions(evidence,name) || deniedUsage.test(evidence) || withoutTechnology(evidence,name) || (index!==null && uncertain.test(evidence)))throw fail(`Describe how you used ${name}, including its name. Do not add technologies you have not used.`);
      return {technology:name,experienceIndex:index,evidence,confirmed:true};
    });
  }
  function augment(profile,uses) {
    const result=structuredClone(profile), names=list(profile.technologies),keys=new Set(names.map(tech.key));
    for(const use of uses) {
      if(!keys.has(tech.key(use.technology))) {names.push(use.technology);keys.add(tech.key(use.technology));}
      if(use.experienceIndex!==null) {
        const role=result.experiences[use.experienceIndex];
        if(!String(role.details || "").includes(use.evidence))role.details=[role.details,use.evidence].filter(Boolean).join("\n");
      }
    }
    result.technologies=names.join(", ");
    return result;
  }
  function unsupported(text,source,names=[]) {
    return unique([...tech.detect(text),...names.filter(name=>tech.mentions(text,name))]).filter(name=>
      !tech.mentions(source,name) || (positiveEvidence(text,name) && !positiveEvidence(source,name)));
  }
  const api={review,postingTechnologies,confirmUses,augment,unsupported,supportingEvidence,automaticPlacements,prioritize};
  if(typeof module!=="undefined" && module.exports)module.exports=api;
  else root.resumeTechnologies=api;
})(typeof window!=="undefined" ? window : globalThis);
