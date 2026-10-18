process.env.JOB_SEARCH_MODE = "live";
process.env.JOB_CATALOG_SYNC_ENABLED = "0";
const fs = require("node:fs");
const nativeFetch = global.fetch;
global.fetch = async (url, options) => {
  if (String(url).endsWith("/api/tags")) return Response.json({ models: [{ name: "fixture-model" }] });
  if (String(url).endsWith("/api/generate")) {
    fs.appendFileSync(process.env.TEST_AI_LOG, "generation\n");
    const input = JSON.parse(options.body);
    if (input.prompt.startsWith("RESUME_TAILOR_V1")) {
      if (process.env.TEST_LIVE_RESUME_AI === "1") return nativeFetch(url, options);
      const {source} = JSON.parse(input.prompt.split("DATA:\n")[1]);
      if (process.env.TEST_TAILOR_DELAY) await new Promise(resolve=>setTimeout(resolve, Number(process.env.TEST_TAILOR_DELAY)));
      return Response.json({response:JSON.stringify({summary:{text:`Software engineer. ${source.summary}`, evidence:source.summary},
        experiences:source.experiences.filter(item=>item.details).map(item=>({index:item.index, text:`- ${item.details}`, evidence:item.details})),
        skillOrder:source.skills.map((_,i)=>i).reverse(), technologyOrder:source.technologies.map((_,i)=>i).reverse()})});
    }
    const dimension = { status: "unknown", reason: "Insufficient evidence", jobEvidence: "", candidateEvidence: "" };
    return Response.json({ response: JSON.stringify({ experience: dimension, technologies: dimension, role: dimension, requirements: dimension,
      minimumYears: 3, minimumYearsEvidence: "3 years of experience", technologyChecks: [] }) });
  }
  if (String(url) !== "https://api.jobspipe.dev/v1/jobs/search") throw new Error("Unexpected external request in test");
  const filters = JSON.parse(options.body);
  fs.appendFileSync(process.env.TEST_PROVIDER_LOG, JSON.stringify(filters) + "\n");
  const job = (id, company, title) => ({ id, company, job_title: title, description: "Build React services. Requires 3 years of experience.",
    technologies: [{ name: "React", slug: "react", strength: "required", confidence: "high" }],
    location: "Hyderabad, India", country_code: "IN", url: `https://example.test/jobs/${id}`, sources: [],
    ...(process.env.TEST_PROVIDER_SALARY==="1" ? {date_posted:new Date(Date.now()-2*86400000).toISOString()} : {}),
    ...(id==="1" || process.env.TEST_PROVIDER_SALARY==="1" && company==="Microsoft" ? {salary_string:"INR 18,00,000 - 24,00,000 a year",salary_type:"observed"} : {}),
    ...(process.env.TEST_PROVIDER_SALARY==="1" && company==="Google" ? {salary_string:"INR 20-30 LPA",salary_type:"estimated"} : {}) });
  if(process.env.TEST_PROVIDER_COMPANY_PAGING === "1") {
    const matched=Boolean(filters.description_or),names=["Apple","Google","Microsoft","Oracle","Salesforce","Zoho"];
    const posting=(name,number)=>({...job(`company-${matched}-${name}-${number}`,name,"Software Engineer"),remote:false,
      description:`Build ${matched ? "React" : "software"} services.${matched && process.env.TEST_TAILOR_TECHNOLOGIES==="1" ? " Use Docker images and PostgreSQL databases." : ""} Requires ${number===3 ? 8 : 3} years of experience.`,
      technologies:matched ? [{name:"React",slug:"react"},...(process.env.TEST_TAILOR_TECHNOLOGIES==="1" ? [{name:"Docker",slug:"docker"},{name:"PostgreSQL",slug:"postgresql"}] : [])] : []});
    if(!filters.company_name_or)return Response.json({data:names.map(name=>posting(name,0)),metadata:{next_cursor:null}});
    const selected=names.filter(name=>filters.company_name_or.includes(name)),offset=Number(filters.cursor || 0),end=Math.min(90,offset+Math.min(10,filters.limit));
    const data=Array.from({length:end-offset},(_,i)=>posting(selected[(offset+i)%selected.length] || "Unrelated",offset+i));
    if(offset===0)data.push(posting("Unrelated",0),{...posting(selected[0],0),url:"https://another.test/the-same-posting"});
    return Response.json({data,metadata:{next_cursor:end<90 ? String(end) : null}});
  }
  if (process.env.TEST_PROVIDER_BULK === "1") {
    const offset=Number(filters.cursor || 0), matched=Boolean(filters.description_or), end=Math.min(225,offset+25);
    return Response.json({data:Array.from({length:end-offset},(_,i)=>{
      const number=offset+i, years=number<25 ? 7 : 3;
      return {...job(`bulk-${matched}-${number}`,process.env.TEST_PROVIDER_MIXED_COMPANIES === "1" && number%3===0 ? "Google" : "Microsoft",matched ? "Frontend Software Engineer" : "Software Engineer"),
        description:`Build ${matched ? "React" : "software"} services.${number<125 ? ` Requires ${years} years of experience.` : ""}`,
        technologies:matched ? [{name:"React",slug:"react"}] : [],
        date_posted:new Date(Date.now()-number*3600000).toISOString()};
    }),metadata:{next_cursor:end<225 ? String(end) : null}});
  }
  if (filters.description_not) {
    const unspecified = (id, company) => ({ ...job(id, company, "Software Engineer"), description: "Build software services. Requires 3 years of experience.", technologies: [], technology_slugs: [] });
    return Response.json({ data: filters.cursor
      ? [unspecified("5", "Google"), unspecified("8", "Microsoft")]
      : [job("1", "Microsoft", "Software Engineer II"), unspecified("5", "Google"),
        { ...job("6", "Microsoft", "Java Engineer"), technologies: [{ name: "Java", slug: "java" }] },
        { ...job("7", "Microsoft", "Engineer"), technologies: undefined }],
      metadata: { next_cursor: filters.cursor ? null : "opaque-unspecified-page" } });
  }
  return Response.json({ data: filters.cursor
    ? [job("1", "Microsoft", "Software Engineer II"), job("4", "Google", "Frontend Engineer")]
    : [job("1", "Microsoft", "Software Engineer II"), job("2", "Google", "Backend Engineer"), job("3", "Microsoft consultants", "Software Engineer")],
  metadata: { next_cursor: filters.cursor ? null : "opaque-second-page" } });
};
