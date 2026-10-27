const {spawn}=require("node:child_process");
const path=require("node:path"),fs=require("node:fs");
const technology=require("./technology-input");

const fail=message=>Object.assign(new Error(message),{status:422});
let pending=0,tail=Promise.resolve();
function changesFor(source,profile) {
  const changes=[];
  const add=(label,before,after)=>{
    before=String(before || "").trim();after=String(after || "").trim();
    if(before===after)return;
    const skillList=label==="Skills" || label==="Technologies";
    if(!after || (!before && !skillList))throw fail(`${label} cannot be added or removed safely in the uploaded PDF. Keep its original wording or upload an editable resume.`);
    const change={label,before,after};
    if(skillList) {
      change.terms=technology.terms(after).map(text=>({text,key:technology.key(text),pattern:technology.pattern(text)}));
      if(!change.terms.length || change.terms.length>128 || change.terms.some(item=>item.text.length>100))throw fail("Choose up to 128 concise skills when updating the PDF.");
    }
    changes.push(change);
  };
  for(const [key,label] of [["summary","Summary"],["skills","Skills"],["technologies","Technologies"]])add(label,source[key],profile[key]);
  (source.experiences || []).forEach((item,index)=>{
    const before=String(item.details || "").trim(),after=String(profile.experiences?.[index]?.details || "").trim();
    const lines=value=>value.split(/\n+/).map(line=>line.replace(/^\s*[-*\u2022]\s*/,"").trim()).filter(Boolean);
    const original=lines(before),updated=lines(after);
    if(original.length>1 && original.length!==updated.length)throw fail("Keep the same number of experience bullets when updating the uploaded PDF.");
    if(original.length===updated.length)original.forEach((line,i)=>add(`Experience ${index+1}, bullet ${i+1}`,line,updated[i]));
    else add(`Experience ${index+1}`,before,after);
  });
  if(changes.length>100 || Buffer.byteLength(JSON.stringify(changes))>200000)throw fail("This PDF has too many changes. Tailor fewer sections at a time.");
  return changes;
}
function runEditor(content,changes,operation="edit") {
  return new Promise((resolve,reject)=>{
    const local=path.join(__dirname,".venv/bin/python3");
    const python=process.env.RESUME_PDF_PYTHON || (fs.existsSync(local) ? local : "python3");
    const env=Object.fromEntries(["PATH","HOME","TMPDIR","LANG","LC_ALL","SYSTEMROOT"].filter(key=>process.env[key]!==undefined).map(key=>[key,process.env[key]]));
    const child=spawn(python,[path.join(__dirname,"uploaded-resume.py")],{stdio:["pipe","pipe","pipe"],env:{...env,PYTHONDONTWRITEBYTECODE:"1"}});
    const output=[];let size=0,diagnostic="",failure;
    const timer=setTimeout(()=>{failure=fail("Updating the PDF took too long. Try a smaller resume.");child.kill("SIGKILL");},30000);
    child.on("error",()=>{clearTimeout(timer);reject(Object.assign(new Error("PDF editing is unavailable. Configure RESUME_PDF_PYTHON and install requirements-pdf.txt on the server."),{status:503}));});
    child.stdout.on("data",chunk=>{size+=chunk.length;if(size>20*1024*1024){failure=fail("The updated PDF is too large.");child.kill("SIGKILL");}else output.push(chunk);});
    child.stderr.on("data",chunk=>{if(diagnostic.length<2000)diagnostic+=chunk.toString();});
    child.on("close",code=>{
      clearTimeout(timer);
      if(failure)return reject(failure);
      if(code!==0) {
        let error;try{error=JSON.parse(diagnostic);}catch{}
        return reject(Object.assign(new Error(error?.error || "This PDF could not be edited safely. Try the original Word resume instead."),{status:error?.status===503 ? 503 : 422}));
      }
      const bytes=Buffer.concat(output);
      if(operation==="summary") {
        try {
          const result=JSON.parse(bytes.toString("utf8"));
          if(result.summary!==null && (typeof result.summary!=="string" || result.summary.length>12000))throw new Error();
          return resolve(result.summary);
        } catch {return reject(fail("The PDF reader did not return a valid summary."));}
      }
      if(bytes.subarray(0,5).toString()!=="%PDF-")return reject(fail("The PDF editor did not return a valid document."));
      resolve(bytes);
    });
    child.stdin.on("error",()=>{});
    child.stdin.end(JSON.stringify({pdf:content.toString("base64"),changes,operation}));
  });
}
function queued(content,changes,operation) {
  if(content.length>10*1024*1024)throw fail("Choose a PDF smaller than 10 MB.");
  if(content.subarray(0,5).toString()!=="%PDF-")throw fail("The uploaded file is not a valid PDF.");
  if(pending>=6)return Promise.reject(Object.assign(new Error("Resume downloads are busy. Please try again shortly."),{status:429}));
  pending++;
  const task=tail.then(()=>runEditor(content,changes,operation));
  tail=task.catch(()=>{});
  return task.finally(()=>pending--);
}
function updateUploadedPdf(content,source,profile) {
  const changes=changesFor(source,profile);
  if(!changes.length)return Promise.resolve(Buffer.from(content));
  return queued(content,changes,"edit");
}
function readUploadedPdfSummary(content) {return queued(content,[],"summary");}
module.exports={changesFor,updateUploadedPdf,readUploadedPdfSummary};
