const test=require("node:test"),assert=require("node:assert/strict");
const tech=require("./technology-input"),plan=require("./resume-technologies");
const {validateDraft,reviewedProfile,draftKey,promptFor}=require("./resume-tailor");
const profile={summary:"Frontend developer building React applications.",technologies:"ReactJS, JavaScript",skills:"Testing",
  experiences:[{title:"Frontend Engineer",company:"One",details:"Built React applications with accessible interfaces."},
    {title:"Backend Engineer",company:"Two",details:"Maintained Java services for customers."}]};
const job={title:"Fullstack Engineer",roleDetails:"Build applications with React, Docker, Java and Kafka.",postingTechnologies:[{name:"React"},{name:"Docker"},{name:"Java"},{name:"Kafka"}]};
const use={technology:"Docker",experienceIndex:1,evidence:"Built Docker images to package Java services.",confirmed:true};
test("technology review separates listed skills, same-role work evidence and unconfirmed gaps",()=>{
  const rows=plan.review(profile,job);
  assert.equal(rows.find(item=>item.name==="React").listed,true);
  assert.equal(rows.find(item=>item.name==="React").work[0].experienceIndex,0);
  assert.equal(rows.find(item=>item.name==="Java").listed,false);
  assert.equal(rows.find(item=>item.name==="Java").work[0].experienceIndex,1);
  assert.equal(rows.find(item=>item.name==="Docker").work.length,0);
  assert.ok(rows.find(item=>item.name==="Kafka"));
  assert.equal(plan.review({...profile,experiences:[{details:"Never used Docker in production."}]},job).find(item=>item.name==="Docker").work.length,0);
  assert.equal(tech.mentions("JavaScript developer","Java"),false);
  assert.equal(tech.mentions("React.js applications","React"),true);
  assert.equal(tech.mentions("Built Go services","Go"),true);
  assert.equal(tech.mentions("Implemented JS interfaces","JavaScript"),true);
  assert.notEqual(tech.key("C#"),tech.key("C++"));
});
test("new technology confirmations require truthful examples, valid placement and posting relevance",()=>{
  assert.deepEqual(plan.confirmUses(profile,[use],job),[use]);
  for(const invalid of [{...use,confirmed:false},{...use,experienceIndex:9},{...use,evidence:"I know it"},
    {...use,evidence:"Never used Docker for any real task."},{...use,technology:"Terraform",evidence:"Built Terraform modules for deployment."}])assert.throws(()=>plan.confirmUses(profile,[invalid],job),{status:400});
  assert.throws(()=>plan.confirmUses(profile,[use,use],job),/distinct/);
  assert.throws(()=>plan.confirmUses(profile,{}),{status:400});
  assert.equal(plan.confirmUses(profile,[{...use,experienceIndex:null,evidence:"Learning Docker by building personal project images."}],job)[0].experienceIndex,null);
  assert.equal(plan.confirmUses(profile,[{...use,evidence:"Deployed Docker containers without downtime."}],job)[0].experienceIndex,1);
  assert.throws(()=>plan.confirmUses(profile,[{...use,evidence:"Built React services without Docker containers."}],job),{status:400});
});
test("approved technologies enter the list and only their confirmed employer receives work facts",()=>{
  const before=structuredClone(profile),augmented=plan.augment(profile,[use]);
  assert.equal(augmented.technologies,"ReactJS, JavaScript, Docker");
  assert.equal(augmented.experiences[0].details,profile.experiences[0].details);
  assert.ok(augmented.experiences[1].details.endsWith(use.evidence));
  assert.deepEqual(profile,before);
  const skillsOnly=plan.augment(profile,[{...use,experienceIndex:null}]);
  assert.deepEqual(skillsOnly.experiences,profile.experiences);
});
test("AI cannot invent work with missing technologies or move approved facts to another role",()=>{
  const augmented=plan.augment(profile,[use]);
  const output={summary:{text:"Terraform expert.",evidence:profile.summary},experiences:[{index:0,text:"Built React and Docker applications.",evidence:profile.experiences[0].details}],skillOrder:[0],technologyOrder:[2,0,1]};
  const result=validateDraft(output,augmented,{originalProfile:profile,technologyConfirmations:[use],job});
  assert.equal(result.omitted,2);
  assert.equal(result.changes.length,1);
  assert.equal(result.changes[0].index,1);
  assert.equal(result.changes[0].confirmedTechnology,true);
  assert.ok(result.changes[0].text.includes(use.evidence));
  assert.ok(result.technologies.startsWith("Docker"));
});
test("review, export and save accept confirmed additions but reject unsupported role placements",()=>{
  const augmented=plan.augment(profile,[use]);
  const input={technologyConfirmations:[use],technologies:"Docker, ReactJS, JavaScript",experienceDetails:augmented.experiences.map(item=>item.details)};
  const result=reviewedProfile(profile,input);
  assert.ok(result.technologies.includes("Docker"));
  assert.equal(result.experiences[1].company,"Two");
  assert.throws(()=>reviewedProfile(profile,{...input,technologyConfirmations:[]}),{status:400});
  assert.throws(()=>reviewedProfile(profile,{...input,experienceDetails:["Built React and Docker applications.",profile.experiences[1].details]}),/adds Docker without supporting/);
  assert.throws(()=>reviewedProfile(profile,{...input,technologyConfirmations:[{...use,experienceIndex:null}]}),/adds Docker without supporting/);
  assert.throws(()=>reviewedProfile(profile,{summary:"Kubernetes expert."}),/adds Kubernetes without supporting/);
  assert.deepEqual(reviewedProfile({summary:"A summary"},{experienceDetails:[]}).experiences,[]);
});
test("AI receives the placement plan as facts and changed confirmations invalidate its cache",()=>{
  const augmented=plan.augment(profile,[use]);
  const prompt=promptFor(augmented,job,{originalProfile:profile,technologyConfirmations:[use],preservePdfLayout:true});
  assert.ok(prompt.includes("ONLY into its specified experienceIndex"));
  assert.ok(prompt.includes(use.evidence));
  assert.ok(prompt.includes("originalBulletCount"));
  const customer={id:"one",resumeVersionId:"main",profile};
  const key=draftKey(customer,job,"http://localhost:11434",[use]);
  assert.notEqual(key,draftKey(customer,job,"http://localhost:11434",[]));
  assert.notEqual(key,draftKey(customer,job,"http://localhost:11434",[{...use,experienceIndex:null}]));
});
test("automatic placement includes supported skills, prioritizes required ones and never imports posting-only gaps",()=>{
  const source={...profile,summary:"Built TypeScript applications. Learning Kubernetes.",skills:"Testing, PostgreSQL"};
  const posting={roleDetails:"React, TypeScript, Java, Docker, PostgreSQL and Kubernetes.",postingTechnologies:[{name:"Java",strength:"required"},{name:"React"},{name:"TypeScript"},{name:"Docker"},{name:"PostgreSQL"},{name:"Kubernetes"}]};
  const before=structuredClone(source),placements=plan.automaticPlacements(source,posting);
  assert.equal(placements[0].technology,"Java");
  assert.equal(placements.find(item=>item.technology==="Java").experienceIndex,1);
  assert.equal(placements.find(item=>item.technology==="React").experienceIndex,0);
  assert.equal(placements.find(item=>item.technology==="TypeScript").section,"summary");
  assert.equal(placements.find(item=>item.technology==="PostgreSQL").section,"technologies");
  assert.ok(!placements.some(item=>["Docker","Kubernetes"].includes(item.technology)));
  const augmented=plan.augment(source,placements);
  assert.ok(augmented.technologies.includes("Java"));assert.ok(augmented.technologies.includes("TypeScript"));
  assert.deepEqual(augmented.experiences,source.experiences);assert.deepEqual(source,before);
  assert.equal(plan.prioritize("JavaScript, ReactJS, Java",placements),"Java, ReactJS, JavaScript");
});
test("automatic additions save without confirmations but cannot turn skills-only evidence into employer-specific work",()=>{
  const source={...profile,summary:"Built TypeScript and RabbitMQ applications."};
  const added="ReactJS, JavaScript, Java, TypeScript, RabbitMQ";
  assert.equal(reviewedProfile(source,{technologies:added}).technologies,added);
  assert.throws(()=>reviewedProfile(source,{technologies:added,experienceDetails:["Built TypeScript and RabbitMQ interfaces.",source.experiences[1].details]}),/without supporting resume evidence/);
  assert.throws(()=>reviewedProfile(source,{technologies:added+", Docker"}),/supported by your resume/);
  for(const details of ["Never used Docker in production.","Learning Docker through tutorials.","Built services without Docker."]) {
    const negative={summary:details,technologies:"React"};
    assert.equal(plan.automaticPlacements(negative,job).some(item=>item.technology==="Docker"),false);
    assert.throws(()=>reviewedProfile(negative,{technologies:"React, Docker"}),{status:400});
    assert.throws(()=>reviewedProfile(negative,{summary:"Built production Docker services."}),{status:400});
  }
});
test("PDF summary evidence can supply omitted profile skills without manual confirmation",()=>{
  const pdfSummary="Frontend developer building React and TypeScript applications.";
  const source={summary:"A shortened saved summary.",technologies:"JavaScript",experiences:[]};
  const placements=plan.automaticPlacements(source,{roleDetails:"Build React and TypeScript applications."},{pdfSummary});
  assert.equal(placements.length,2);assert.ok(placements.every(item=>item.section==="summary"));
  const input={summary:"Built React and TypeScript applications.",technologies:"React, TypeScript, JavaScript"};
  assert.equal(reviewedProfile(source,input,{pdfSummary}).technologies,input.technologies);
  assert.throws(()=>reviewedProfile(source,input),{status:400});
});
