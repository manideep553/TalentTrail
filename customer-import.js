const { parse } = require("csv-parse/sync");
const ExcelJS = require("exceljs");
const { Open } = require("unzipper");

const phoneKey = value => String(value || "").replace(/\D/g, "").replace(/^00/, "");
const emailKey = value => String(value || "").trim().toLowerCase();
const invalid = message => Object.assign(new Error(message), { status: 400 });
const headers = { name:"name", fullname:"name", firstname:"firstName", lastname:"lastName", email:"email", emailaddress:"email", phone:"mobile", phonenumber:"mobile", mobile:"mobile", mobilenumber:"mobile", region:"region", location:"region" };

async function readImport(body) {
  if (typeof body.file !== "string" || body.file.length > 550000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(body.file)) throw invalid("Choose a CSV or XLSX file up to 400 KB.");
  const data = Buffer.from(body.file, "base64");
  if (!data.length || data.length > 400000) throw invalid("Choose a file up to 400 KB.");
  let table;
  if (/\.csv$/i.test(body.name || "")) {
    try { table = parse(data, { bom:true, skip_empty_lines:true, relax_column_count:true, max_record_size:20000, to:502 }); }
    catch { throw invalid("The CSV could not be read. Check its quotes and comma-separated columns."); }
  } else if (/\.xlsx$/i.test(body.name || "")) {
    try {
      const archive = await Open.buffer(data);
      if (archive.files.length > 2000 || archive.files.reduce((total,file)=>total+file.uncompressedSize,0)>10000000) throw invalid("The expanded workbook is too large. Use a smaller customer sheet.");
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(data, { ignoreNodes:["picture", "drawing", "extLst"] });
      const sheet = workbook.worksheets[0];
      if (!sheet || sheet.rowCount > 501 || sheet.columnCount > 30) throw invalid("Use up to 500 customer rows and 30 columns on the first worksheet.");
      table = [];
      sheet.eachRow(row => table.push(Array.from({length:sheet.columnCount}, (_, i) => {
        const cell = row.getCell(i + 1);
        if (cell.type === ExcelJS.ValueType.Formula) throw invalid("Replace spreadsheet formulas with values before importing.");
        return cell.text;
      })));
    } catch (error) { throw error.status ? error : invalid("The Excel file could not be read. Use an .xlsx workbook."); }
  } else throw invalid("Supported files: .csv and .xlsx.");
  if (table.length < 2 || table.length > 501 || table[0].length > 30) throw invalid("Include a header and between 1 and 500 customer rows.");
  const columns = table[0].map(value => {
    const key=String(value).toLowerCase().replace(/[^a-z]/g, "");
    return Object.hasOwn(headers,key)?headers[key]:"";
  });
  if (!columns.includes("email") || !columns.includes("region") || (!columns.includes("name") && !columns.includes("firstName"))) throw invalid("Required columns: Name (or First name and Last name), Email, Region. Phone is optional.");
  const mapped = columns.filter(Boolean);
  if (new Set(mapped).size !== mapped.length) throw invalid("Use only one column for each customer field.");
  return table.slice(1).map((values, index) => {
    const row = { row:index + 2 };
    columns.forEach((key, i) => { if (key) row[key] = String(values[i] ?? "").trim(); });
    row.name = row.name || [row.firstName, row.lastName].filter(Boolean).join(" ");
    row.email = emailKey(row.email);
    row.mobile = row.mobile || "";
    row.error = !row.name || row.name.length > 200 ? "Name is required (up to 200 characters)."
      : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email) || row.email.length > 254 ? "A valid email is required."
      : !row.region || row.region.length > 200 ? "Region is required (up to 200 characters)."
      : row.mobile && (!/^[+\d\s().-]+$/.test(row.mobile) || phoneKey(row.mobile).length < 7 || phoneKey(row.mobile).length > 15) ? "Use a valid phone number, including country code where available." : "";
    return row;
  });
}

function checkDuplicates(rows, customers) {
  const emails = new Map(customers.map(row => [emailKey(row.email), row.name]));
  const phones = new Map(customers.filter(row => phoneKey(row.mobile)).map(row => [phoneKey(row.mobile), row.name]));
  return rows.map(row => {
    const phone = phoneKey(row.mobile);
    const duplicate = emails.get(row.email) || (phone && phones.get(phone));
    const error = row.error || (duplicate ? `Duplicate email or phone: ${duplicate}` : "");
    if (!error) { emails.set(row.email, `row ${row.row}`); if (phone) phones.set(phone, `row ${row.row}`); }
    return {...row, error};
  });
}

module.exports = { readImport, checkDuplicates, phoneKey, emailKey };
