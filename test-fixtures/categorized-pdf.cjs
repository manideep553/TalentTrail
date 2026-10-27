const {PDFDocument}=require("pdfkit");
const rows=[
  ["Languages:","Java, Python-3, JavaScript, TypeScript"],
  ["Web / Media:","Vue.js, ReactJS"],
  ["Frameworks:","Spring Boot, Spring Data JPA, ReactJS"],
  ["Databases:","MySQL"],
  ["Versioning tools:","GitHub, Bitbucket"],
  ["Other:","JUnit, Design Patterns, Agile methodologies"]
];
function categorizedPdf({duplicate=false,occupied=false,crowded=false,heading=true}={}) {
  return new Promise((resolve,reject)=>{
    const doc=new PDFDocument({size:"A4",margin:48}),chunks=[];
    doc.on("data",chunk=>chunks.push(chunk));doc.on("end",()=>resolve(Buffer.concat(chunks)));doc.on("error",reject);
    doc.rect(0,0,doc.page.width,doc.page.height).fill("#ffffff");
    doc.font("Helvetica-Bold").fontSize(24).fillColor("#326b8b").text("Jordan Lee",48,48);
    doc.font("Helvetica").fontSize(10).fillColor("#222222").text("jordan@example.test",48,88);
    if(heading)doc.font("Helvetica-Bold").fontSize(12).text("Technical Skills",48,120);
    rows.forEach(([label,value],index)=>{
      doc.font("Helvetica").fontSize(10).text(label,48,145+index*14);
      doc.text(value,182,145+index*14);
    });
    if(occupied)doc.rect(48,232,490,9).fill("#cccccc");
    doc.font("Helvetica-Bold").fontSize(12).fillColor("#222222").text("EXPERIENCE",48,crowded ? 231 : 270);
    doc.font("Helvetica").fontSize(10).text("Engineer at Example | 2020 - 2023",48,300);
    doc.text("Built accessible React dashboards.",48,325);
    doc.font("Helvetica-Bold").fontSize(12).text("EDUCATION",48,400);
    doc.font("Helvetica").fontSize(10).text("Example University - Bachelor of Engineering",48,425);
    if(duplicate) {
      doc.font("Helvetica-Bold").fontSize(12).text("Technical Skills",48,550);
      doc.font("Helvetica").fontSize(10).text("JavaScript, TypeScript",48,575);
      doc.font("Helvetica-Bold").fontSize(12).text("CERTIFICATIONS",48,625);
    }
    doc.end();
  });
}
module.exports={categorizedPdf,rows};
