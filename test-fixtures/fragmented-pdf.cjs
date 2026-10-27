const {PDFDocument}=require("pdfkit");
const summaryLines=["Frontend developer building accessible React", "applications and testing reusable components."];
function fragmentedPdf({heading=true,duplicateHeading=false,sidebar=false,technologies="React, JavaScript",experienceDetails="Built React dashboards for customers."}={}) {
  return new Promise((resolve,reject)=>{
    const doc=new PDFDocument({size:"A4",margin:48}),chunks=[];
    doc.on("data",chunk=>chunks.push(chunk));doc.on("end",()=>resolve(Buffer.concat(chunks)));doc.on("error",reject);
    const fragments=(text,x,y,size=10,bold=false)=>{
      doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(size);
      const letters=Array.from(text).map((char,index)=>({char,x:x+doc.widthOfString(text.slice(0,index))}));
      // Some Word/PDF exports write individual glyphs out of reading order, at a scaled font size.
      for(const letter of letters.reverse())if(letter.char!==" ") {
        doc.save().scale(0.75).fontSize(size/0.75).text(letter.char,letter.x/0.75,y/0.75,{lineBreak:false}).restore();
      }
    };
    doc.rect(24,24,6,780).fill("#326b8b");
    doc.font("Helvetica-Bold").fontSize(24).fillColor("#326b8b").text("Jordan Lee",48,48);
    doc.font("Helvetica").fontSize(10).fillColor("#222222").text("jordan@example.test",48,88);
    if(heading)fragments("Professional Summary",48,125,12,true);
    summaryLines.forEach((line,i)=>fragments(line,48,150+i*15));
    if(sidebar) {
      fragments("Projects",370,125,12,true);
      fragments("Private sidebar content",370,150);
    }
    doc.font("Helvetica-Bold").fontSize(12).text("EXPERIENCE",48,205);
    doc.font("Helvetica").fontSize(10).text("Engineer at Example | 2020 - 2023",48,230);
    fragments(experienceDetails,48,255);
    doc.font("Helvetica").fontSize(10).text("Testing, Accessibility",48,310).text(technologies,48,335);
    doc.font("Helvetica-Bold").fontSize(12).text("EDUCATION AND CERTIFICATIONS",48,400);
    doc.font("Helvetica").fontSize(10).text("Example University - Bachelor of Engineering",48,425);
    if(duplicateHeading) {
      fragments("Professional Summary",48,550,12,true);
      summaryLines.forEach((line,i)=>fragments(line,48,575+i*15));
      doc.font("Helvetica-Bold").fontSize(12).text("SKILLS",48,625);
    }
    doc.end();
  });
}
module.exports={fragmentedPdf,summaryLines};
