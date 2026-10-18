const pdfjs=require("../pdf.min.js");
pdfjs.GlobalWorkerOptions.workerSrc=require.resolve("../pdf.worker.min.js");
module.exports=async bytes=>{
  const pdf=await pdfjs.getDocument({data:new Uint8Array(bytes),isEvalSupported:false,disableFontFace:true}).promise;
  try {
    const pages=[];
    for(let index=1;index<=pdf.numPages;index++) {
      const page=await pdf.getPage(index), content=await page.getTextContent();
      pages.push({text:content.items.map(item=>item.str).join(" "),items:content.items,size:page.view});
    }
    return pages;
  } finally {await pdf.destroy();}
};
