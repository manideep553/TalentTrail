const {PDFDocument} = require("pdfkit");
const path = require("node:path");
const {searchTitles} = require("./role-options");
const {calculatedYears} = require("./experience-options");

const text = value => String(value || "").trim();
const list = value => text(value).split(/[,\n]+/).map(text).filter(Boolean);
function month(value) {
  const match = text(value).match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  return match ? new Date(Date.UTC(Number(match[1]),Number(match[2])-1,1)).toLocaleDateString("en",{month:"short",year:"numeric",timeZone:"UTC"}) : text(value);
}
function documentData(profile) {
  if (Buffer.byteLength(JSON.stringify(profile),"utf8") > 200000) throw Object.assign(new Error("This resume is too long to export as one PDF. Shorten the saved version and try again."),{status:422});
  const experiences = (profile.experiences || []).map(item=>({
    heading:[item.title,item.company].map(text).filter(Boolean).join(", "),
    dates:[month(item.startDate),month(item.endDate)].filter(Boolean).join(" - "),
    bullets:text(item.details).split(/\n+/).map(line=>line.replace(/^\s*[-*\u2022]\s+/,"").trim()).filter(Boolean)
  })).filter(item=>item.heading || item.dates || item.bullets.length);
  const years = calculatedYears(profile.experiences || []);
  const months = years === null ? 0 : Math.round(years*12);
  const experience = months ? [Math.floor(months/12) ? `${Math.floor(months/12)} ${Math.floor(months/12)===1 ? "year" : "years"}` : "",months%12 ? `${months%12} ${months%12===1 ? "month" : "months"}` : ""].filter(Boolean).join(" ") : "";
  return {
    name:text(profile.fullName) || [profile.firstName,profile.lastName].map(text).filter(Boolean).join(" ") || "Resume",
    headline:searchTitles(profile.roleCategories,profile.jobTitles)[0] || searchTitles([], (profile.experiences || []).map(item=>item.title))[0] || "",
    contact:[profile.email,profile.mobile].map(text).filter(Boolean).join(" | "),
    details:[experience ? `Experience: ${experience}` : "",profile.packageDetails ? `Expected package: ${profile.packageDetails}` : ""].filter(Boolean).join(" | "),
    summary:text(profile.summary),overview:text(profile.experienceSummary),skills:list(profile.skills),technologies:list(profile.technologies),experiences
  };
}
function resumeFilename(profile, name) {
  const stem=[profile.fullName || [profile.firstName,profile.lastName].filter(Boolean).join(" "),name].filter(Boolean).join(" - ")
    .replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g,"-").trim().slice(0,140) || "Resume";
  return `${stem}.pdf`;
}
function resumePdf(profile, name) {
  const data=documentData(profile);
  return new Promise((resolve,reject)=>{
    const doc=new PDFDocument({size:"A4",margins:{top:48,bottom:48,left:48,right:48},font:null,
      info:{Title:`${data.name} - ${name}`,Author:data.name,Creator:"TalentTrail"}});
    const chunks=[];
    doc.on("data",chunk=>chunks.push(chunk));
    doc.on("end",()=>resolve(Buffer.concat(chunks)));
    doc.on("error",reject);
    try {
      doc.registerFont("Resume",path.join(__dirname,"assets/fonts/NotoSans-Regular.ttf"));
      doc.registerFont("ResumeBold",path.join(__dirname,"assets/fonts/NotoSans-Bold.ttf"));
      const left=48, width=doc.page.width-96;
      const room = height => {if(doc.y+height > doc.page.height-48)doc.addPage();};
      const body = value => {doc.font("Resume").fontSize(10).fillColor("#29342f").text(value,left,doc.y,{width,lineGap:3,paragraphGap:5});};
      const heading = title => {
        room(64);
        doc.moveDown(0.7).font("ResumeBold").fontSize(10).fillColor("#315d49").text(title,left,doc.y,{width});
        doc.moveDown(0.5);
      };
      doc.font("ResumeBold").fontSize(23).fillColor("#22382e").text(data.name,left,doc.y,{width,lineGap:2});
      if(data.headline)doc.moveDown(0.25).font("Resume").fontSize(11).fillColor("#315d49").text(data.headline,left,doc.y,{width});
      for(const line of [data.contact,data.details].filter(Boolean))doc.moveDown(0.35).font("Resume").fontSize(9).fillColor("#53645e").text(line,left,doc.y,{width,lineGap:2});
      doc.moveDown(0.8);
      doc.moveTo(left,doc.y).lineTo(left+width,doc.y).lineWidth(1).strokeColor("#9ab3a5").stroke();
      doc.moveDown(0.4);
      for(const [title,value] of [["SUMMARY",data.summary],["EXPERIENCE OVERVIEW",data.overview],["SKILLS",data.skills.join(", ")],["TECHNOLOGIES",data.technologies.join(", ")]]) {
        if(value){heading(title);body(value);}
      }
      if(data.experiences.length)heading("EXPERIENCE");
      for(const role of data.experiences) {
        room(70);
        if(role.heading)doc.font("ResumeBold").fontSize(10.5).fillColor("#29342f").text(role.heading,left,doc.y,{width,lineGap:2});
        if(role.dates)doc.moveDown(0.25).font("Resume").fontSize(9).fillColor("#53645e").text(role.dates,left,doc.y,{width});
        if(role.bullets.length)doc.moveDown(0.5).font("Resume").fontSize(10).fillColor("#29342f").list(role.bullets,left,doc.y,{width,bulletRadius:1.7,textIndent:12,bulletIndent:0,lineGap:3,paragraphGap:4});
        doc.moveDown(0.8);
      }
      doc.end();
    } catch(error) {doc.destroy();reject(error);}
  });
}
module.exports={documentData,resumeFilename,resumePdf};
