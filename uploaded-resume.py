"""Conservative PDF edits: remove matched text objects, never paint over old text."""
import base64
import ctypes
import io
import json
from pathlib import Path
import re
import statistics
import sys
import unicodedata


class UnsafeEdit(Exception):
    pass


def normalized(text):
    return "".join(c for c in unicodedata.normalize("NFKC", text).casefold() if c.isalnum() or c in "+#")


def pointer(value):
    return ctypes.cast(value, ctypes.c_void_p).value


def bounds(raw, obj):
    values = [ctypes.c_float() for _ in range(4)]
    if not raw.FPDFPageObj_GetBounds(obj, *values):
        raise UnsafeEdit("Could not measure a PDF text section.")
    return tuple(value.value for value in values)


def text_object(pdf, font, size, text, raw, api):
    obj = api.PdfObject(raw.FPDFPageObj_CreateTextObj(pdf, font, size), pdf=pdf)
    encoded = text.encode("utf-16-le") + b"\0\0"
    buffer = (ctypes.c_ushort * (len(encoded) // 2)).from_buffer_copy(encoded)
    if not raw.FPDFText_SetText(obj, buffer):
        obj.close()
        raise UnsafeEdit("Some replacement characters are not supported by this PDF.")
    return obj


def wrap(pdf, font, size, text, width, raw, api):
    def measure(value):
        obj = text_object(pdf, font, size, value, raw, api)
        box = bounds(raw, obj)
        obj.close()
        return box[2] - box[0]

    result = []
    for paragraph in text.splitlines():
        line = ""
        for word in paragraph.split():
            proposed = f"{line} {word}" if line else word
            if measure(proposed) <= width:
                line = proposed
            else:
                if not line or measure(word) > width:
                    return None
                result.append(line)
                line = word
        if line:
            result.append(line)
    return result


SUMMARY_HEADINGS = {"summary", "professionalsummary", "profile", "professionalprofile", "careersummary", "aboutme"}
SKILL_HEADINGS = {"skills", "technicalskills", "technologies", "techstack", "technicalexpertise", "technicalproficiencies", "coreskills", "skillsandexpertise"}
SECTION_HEADINGS = SUMMARY_HEADINGS | {
    "skills", "technicalskills", "corecompetencies", "technologies", "experience", "workexperience",
    "professionalexperience", "employmenthistory", "education", "projects", "certifications",
    "educationandcertifications", "qualifications", "achievements", "awards", "languages", "interests",
} | SKILL_HEADINGS


def font_size(obj):
    return obj.get_font_size() * abs(obj.get_matrix().d)


def layout(page, textpage, raw):
    page_objects = list(page.get_objects(max_depth=1, textpage=textpage))
    objects = {pointer(obj.raw): obj for obj in page_objects}
    lines = []
    for obj in sorted((o for o in page_objects if o.type == raw.FPDF_PAGEOBJ_TEXT), key=lambda o: -o.get_matrix().f):
        text = obj.extract().strip()
        if not text:
            continue
        baseline = obj.get_matrix().f
        line = lines[-1] if lines and abs(lines[-1][0]-baseline) <= 0.75 else None
        if line is None:
            line = (baseline, [])
            lines.append(line)
        line[1].append((obj, text))
    runs = []
    for baseline, items in lines:
        run = None
        for obj, text in sorted(items, key=lambda item: item[0].get_bounds()[0]):
            box, size = obj.get_bounds(), font_size(obj)
            if run is None or box[0]-run["box"][2] > max(30, size*3):
                run = {"items": [], "text": "", "box": box, "size": size, "baseline": baseline}
                runs.append(run)
            gap = box[0]-run["box"][2]
            run["text"] += (" " if run["text"] and gap > size*0.18 else "") + text
            run["items"].append(obj)
            left, bottom, right, top = run["box"]
            run["box"] = (min(left, box[0]), min(bottom, box[1]), max(right, box[2]), max(top, box[3]))
    return {"objects": objects, "positions": {pointer(obj.raw): i for i, obj in enumerate(page_objects)}, "runs": runs}


def summary_section(data, page):
    headings = [run for run in data["runs"] if normalized(run["text"]) in SUMMARY_HEADINGS]
    sections = []
    for heading in headings:
        left, bottom, right, _ = heading["box"]
        # A known following heading provides a hard boundary, not a fuzzy text guess.
        following = [run for run in data["runs"] if run["box"][3] < bottom-1
                     and abs(run["box"][0]-left) < 36 and normalized(run["text"]) in SECTION_HEADINGS]
        if not following:
            continue
        boundary = max(following, key=lambda run: run["box"][3])
        limit = page.get_width()-24
        for run in data["runs"]:
            if run["box"][0] > right+30 and run["box"][3] > boundary["box"][3] and run["box"][1] < heading["box"][3] and normalized(run["text"]) in SECTION_HEADINGS:
                limit = min(limit, run["box"][0]-10)
        body = [run for run in data["runs"] if run["box"][3] < bottom-0.5 and run["box"][1] > boundary["box"][3]+1
                and run["box"][0] >= left-3 and run["box"][2] <= limit]
        if not body or len(body) > 40 or body[0]["box"][0] > left+60:
            continue
        if any(normalized(run["text"]) in SECTION_HEADINGS or run["size"] > heading["size"]*1.05
               or (run["size"] >= heading["size"]*0.98 and len(normalized(run["text"])) < 80) for run in body):
            continue
        text = "\n".join(run["text"] for run in body)
        if not 12 <= len(normalized(text)) <= 6000:
            continue
        sections.append({"ids": {pointer(obj.raw) for run in body for obj in run["items"]}, "text": text})
    return sections


def skill_sections(data, page):
    sections = []
    headings = [run for run in data["runs"] if normalized(run["text"]) in SKILL_HEADINGS]
    for heading in headings:
        left, bottom, right, top = heading["box"]
        following = [run for run in data["runs"] if run["box"][3] < bottom-1 and abs(run["box"][0]-left) < 36
                     and run["size"] >= heading["size"]*0.95 and normalized(run["text"]) in SECTION_HEADINGS]
        if not following:
            continue
        boundary = max(following, key=lambda run: run["box"][3])
        limit = page.get_width()-24
        for run in data["runs"]:
            if run["box"][0] > right+30 and run["box"][3] > boundary["box"][3] and run["box"][1] < top and normalized(run["text"]) in SECTION_HEADINGS:
                limit = min(limit, run["box"][0]-10)
        body = [run for run in data["runs"] if run["box"][3] < bottom-0.5 and run["box"][1] > boundary["box"][3]+1
                and run["box"][0] >= left-3 and run["box"][2] <= limit]
        if not body or len(body)>80 or any(run["size"] > heading["size"]*1.05 for run in body):
            continue
        baselines = sorted({round(run["baseline"], 1) for run in body})
        if any(b-a > max(run["size"] for run in body)*3 for a, b in zip(baselines, baselines[1:])):
            continue
        sections.append({"body": body, "text": "\n".join(run["text"] for run in body), "limit": limit,
                         "boundary": boundary["box"][3], "heading": heading})
    return headings, sections


def skill_addition(pdf, changes, raw):
    found, heading_count = [], 0
    for number, page in enumerate(pdf):
        if page.get_rotation() != 0:
            raise UnsafeEdit("Rotated PDF pages cannot be edited safely.")
        textpage = page.get_textpage()
        if textpage.count_chars()>200000:
            raise UnsafeEdit("This PDF contains too much text to edit safely.")
        data = layout(page, textpage, raw)
        headings, sections = skill_sections(data, page)
        heading_count += len(headings)
        for section in sections:
            found.append((number, section))
        textpage.close()
        page.close()
    if heading_count != 1 or len(found) != 1:
        raise UnsafeEdit("The PDF needs one clearly bounded Skills or Technical Skills section to add technologies safely. The original has not been changed.")
    number, section = found[0]
    missing, seen, terms = [], set(), []
    for change in sorted(changes, key=lambda item: item["label"] != "Technologies"):
        for term in change.get("terms", []):
            if term["key"] in seen:
                continue
            seen.add(term["key"])
            terms.append(term)
            if not re.search(term["pattern"], section["text"], re.IGNORECASE):
                missing.append(term["text"])
    if not terms:
        raise UnsafeEdit("No readable skills were supplied for the PDF update.")
    if not missing:
        return [], terms
    body = section["body"]
    left = min(run["box"][0] for run in body)
    top = min(run["box"][1] for run in body)-3
    bottom, right = section["boundary"]+3, section["limit"]
    if top-bottom < 5 or right-left < 50:
        raise UnsafeEdit("There is not enough space below the PDF's skill groups to add more technologies safely. The original has not been changed.")
    # Only use empty space inside the existing section; never replace its categorized rows.
    page = pdf[number]
    objects = list(page.get_objects(max_depth=1))
    for obj in objects:
        x0, y0, x1, y1 = obj.get_bounds()
        if x1>left+0.5 and x0<right-0.5 and y1>bottom+0.5 and y0<top+0.5:
            fill, stroke = ctypes.c_int(), ctypes.c_int()
            color = [ctypes.c_uint() for _ in range(4)]
            background = (obj.type == raw.FPDF_PAGEOBJ_PATH and x0 <= 0.5 and y0 <= 0.5
                          and x1 >= page.get_width()-0.5 and y1 >= page.get_height()-0.5
                          and raw.FPDFPath_GetDrawMode(obj, fill, stroke) and not stroke.value
                          and raw.FPDFPageObj_GetFillColor(obj, *color) and all(value.value == 255 for value in color))
            if background:
                continue
            raise UnsafeEdit("The space below the PDF's skill groups is occupied. The original has not been changed.")
    # Resolve style from fresh handles, not text objects belonging to a previously closed page.
    textpage = page.get_textpage()
    current = layout(page, textpage, raw)
    _, fresh = skill_sections(current, page)
    representative = fresh[0]["body"][-1]["items"][0]
    size = statistics.median(run["size"] for run in body)
    color = [ctypes.c_uint() for _ in range(4)]
    if not raw.FPDFPageObj_GetFillColor(representative, *color):
        raise UnsafeEdit("Could not preserve the PDF skill text color.")
    textpage.close()
    page.close()
    change = {"label": "Additional technologies", "after": "Additional: " + ", ".join(missing)}
    return [{"page": number, "ids": set(), "box": (left, bottom, right, top), "size": size,
             "color": [value.value for value in color], "change": change}], terms


def editing_plans(pdf, changes, raw):
    plans, fallback, exact = [], [], []
    for change in changes:
        try:
            plans.extend(locate(pdf, [change], raw))
            exact.append(change)
        except UnsafeEdit:
            if change["label"] not in {"Skills", "Technologies"}:
                raise
            fallback.append(change)
    terms = []
    if fallback:
        additions, terms = skill_addition(pdf, fallback, raw)
        plans.extend(additions)
    used = set()
    for plan in plans:
        keys = {(plan["page"], index) for index in plan["ids"]}
        if used.intersection(keys):
            raise UnsafeEdit("Two suggestions overlap in the uploaded PDF. Apply one section at a time.")
        used.update(keys)
    return plans, exact, terms


def streams(textpage, data, raw):
    native = []
    for index in range(textpage.count_chars()):
        code = raw.FPDFText_GetUnicode(textpage, index)
        owner = pointer(raw.FPDFText_GetTextObject(textpage, index))
        native.extend((char, owner) for char in normalized(chr(code)) if code)
    visual = [(char, pointer(obj.raw)) for run in data["runs"] for obj in run["items"] for char in normalized(obj.extract())]
    return native, visual


def match_objects(stream, needle):
    compact = "".join(char for char, _ in stream)
    owners = {}
    for index, (_, owner) in enumerate(stream):
        owners.setdefault(owner, set()).add(index)
    result = []
    start = compact.find(needle)
    while start >= 0:
        selected = set(range(start, start+len(needle)))
        ids = {stream[index][1] for index in selected}
        if None not in ids and all(owners[key].issubset(selected) for key in ids):
            result.append(ids)
        start = compact.find(needle, start+1)
    return result


def locate(pdf, changes, raw):
    plans = []
    used = set()
    for change in changes:
        needle = normalized(change["before"])
        short_list = change["label"] in {"Skills", "Technologies"} and 2 <= len(needle) < 12
        if len(needle) < 12 and not short_list:
            raise UnsafeEdit(f'{change["label"]} is too short to identify safely in the uploaded PDF. Keep its original wording.')
        matches, sections, heading_count = [], [], 0
        for number in range(len(pdf)):
            page = pdf[number]
            if page.get_rotation() != 0:
                raise UnsafeEdit("Rotated PDF pages cannot be edited safely. Upload an unrotated or editable resume.")
            textpage = page.get_textpage()
            if textpage.count_chars() > 200000:
                raise UnsafeEdit("This PDF contains too much text to edit safely.")
            data = layout(page, textpage, raw)
            heading_count += sum(normalized(run["text"]) in SUMMARY_HEADINGS for run in data["runs"])
            objects, positions = data["objects"], data["positions"]
            found = []
            for stream in streams(textpage, data, raw):
                for ids in match_objects(stream, needle):
                    # Short skill lists are safe only as an entire standalone text object, never a word in a sentence.
                    if short_list and (len(ids) != 1 or any(key not in objects or normalized(objects[key].extract()) != needle for key in ids)):
                        continue
                    if ids not in found:
                        found.append(ids)
            candidates = [(ids, False) for ids in found]
            if change["label"] == "Summary":
                for section in summary_section(data, page):
                    # A saved summary may be shortened. Replace its complete labeled section, including punctuation.
                    candidates = [(section["ids"] if ids.issubset(section["ids"]) else ids, fallback) for ids, fallback in candidates]
                    candidates.append((section["ids"], True))
            for ids, is_section in candidates:
                if any(key not in objects for key in ids):
                    raise UnsafeEdit(f'{change["label"]} contains nested PDF text. Upload an editable resume to change it safely.')
                chosen = [objects[key] for key in ids]
                if any(obj.type != raw.FPDF_PAGEOBJ_TEXT or abs(obj.get_matrix().b) > 0.001 or abs(obj.get_matrix().c) > 0.001 or obj.get_matrix().a <= 0 or obj.get_matrix().d <= 0 for obj in chosen):
                    raise UnsafeEdit("Rotated or nested text cannot be changed safely in this PDF.")
                boxes = [obj.get_bounds() for obj in chosen]
                left, bottom = min(b[0] for b in boxes), min(b[1] for b in boxes)
                right, top = max(b[2] for b in boxes), max(b[3] for b in boxes)
                # Stay within this column and stop before neighboring content.
                allowed_right = page.get_width() - 24
                allowed_bottom = bottom - 2
                for key, obj in objects.items():
                    if key in ids:
                        continue
                    x0, y0, x1, y1 = obj.get_bounds()
                    if x0 >= right and y1 > bottom and y0 < top:
                        allowed_right = min(allowed_right, x0 - 5)
                for key, obj in objects.items():
                    if key in ids:
                        continue
                    x0, y0, x1, y1 = obj.get_bounds()
                    if x1 > left and x0 < allowed_right and y1 <= bottom:
                        allowed_bottom = max(allowed_bottom, y1 + 2)
                region_bottom = max(bottom-2, allowed_bottom)
                for key, obj in objects.items():
                    if key in ids or obj.type != raw.FPDF_PAGEOBJ_TEXT:
                        continue
                    x0, y0, x1, y1 = obj.get_bounds()
                    if x1 > left+0.5 and x0 < allowed_right-0.5 and y1 > region_bottom+0.5 and y0 < top+0.5 and normalized(obj.extract()):
                        raise UnsafeEdit("Another PDF text section overlaps this edit. Upload an editable resume to change it safely.")
                size = statistics.median(font_size(obj) for obj in chosen)
                first = min(chosen, key=lambda obj: abs(font_size(obj)-size))
                color = [ctypes.c_uint() for _ in range(4)]
                if not raw.FPDFPageObj_GetFillColor(first, *color):
                    raise UnsafeEdit("Could not preserve the PDF text color.")
                plan = {"page": number, "ids": {positions[key] for key in ids}, "box": (left, region_bottom, allowed_right, top+1),
                        "size": size, "color": [v.value for v in color], "change": change}
                (sections if is_section else matches).append(plan)
            textpage.close()
            page.close()
        if change["label"] == "Summary" and len(matches) <= 1 and len(sections) == 1 and heading_count == 1:
            matches = sections
        if len(matches) != 1:
            raise UnsafeEdit(f'{change["label"]} could not be identified safely in the uploaded PDF. Keep this suggestion unchecked, or upload a PDF with a clearly labeled section.')
        plan = matches[0]
        keys = {(plan["page"], key) for key in plan["ids"]}
        if used.intersection(keys):
            raise UnsafeEdit("Two suggestions overlap in the uploaded PDF. Apply one section at a time.")
        used.update(keys)
        plans.append(plan)
    return plans


def open_pdf(payload, api, raw):
    content = base64.b64decode(payload["pdf"], validate=True)
    pdf = api.PdfDocument(content)
    if len(pdf) > 20 or len(pdf) < 1:
        raise UnsafeEdit("Upload a PDF with 1 to 20 pages.")
    if raw.FPDF_GetSignatureCount(pdf) or raw.FPDFDoc_GetPageMode(pdf) == raw.PAGEMODE_USEATTACHMENTS:
        raise UnsafeEdit("Signed PDFs or PDF portfolios cannot be edited. Upload an unsigned resume.")
    if raw.FPDF_GetSecurityHandlerRevision(pdf) >= 0:
        raise UnsafeEdit("Encrypted PDFs cannot be edited. Upload an unlocked resume.")
    return pdf


def read_summary(payload, api, raw):
    pdf = open_pdf(payload, api, raw)
    sections, heading_count = [], 0
    try:
        for page in pdf:
            if page.get_rotation() != 0:
                raise UnsafeEdit("Rotated PDF pages cannot be edited safely.")
            textpage = page.get_textpage()
            if textpage.count_chars() > 200000:
                raise UnsafeEdit("This PDF contains too much text to edit safely.")
            data = layout(page, textpage, raw)
            heading_count += sum(normalized(run["text"]) in SUMMARY_HEADINGS for run in data["runs"])
            sections.extend(summary_section(data, page))
            textpage.close()
            page.close()
        return {"summary": sections[0]["text"] if len(sections) == 1 and heading_count == 1 else None}
    finally:
        pdf.close()


def edit(payload, api, raw):
    pdf = open_pdf(payload, api, raw)
    plans, exact, skill_terms = editing_plans(pdf, payload["changes"], raw)
    if not plans:
        pdf.close()
        return base64.b64decode(payload["pdf"], validate=True)
    font_data = (Path(__file__).parent / "assets/fonts/NotoSans-Regular.ttf").read_bytes()
    font_buffer = (ctypes.c_ubyte * len(font_data)).from_buffer_copy(font_data)
    font = raw.FPDFText_LoadFont(pdf, font_buffer, len(font_data), raw.FPDF_FONT_TRUETYPE, True)
    if not font:
        raise UnsafeEdit("Could not load the replacement font.")
    prepared = []
    for plan in plans:
        left, bottom, right, top = plan["box"]
        minimum = min(plan["size"], max(9, plan["size"]*0.85))
        size = plan["size"]
        lines = None
        while size >= minimum-0.01:
            candidate = wrap(pdf, font, size, plan["change"]["after"], right-left, raw, api)
            if candidate:
                probe = text_object(pdf, font, size, "Ag", raw, api)
                measured = bounds(raw, probe)
                probe.close()
                height = measured[3] - measured[1] + (len(candidate)-1)*size*1.25
                if height <= top-bottom:
                    lines = candidate
                    break
            size -= 0.25
        if not lines:
            raise UnsafeEdit(f'{plan["change"]["label"]} does not fit in the uploaded PDF. Shorten its suggestion or leave it unchecked; the original has not been changed.')
        new_objects = []
        y = top
        for line in lines:
            obj = text_object(pdf, font, size, line, raw, api)
            box = bounds(raw, obj)
            obj.set_matrix(api.PdfMatrix(e=left-box[0], f=y-box[3]))
            raw.FPDFPageObj_SetFillColor(obj, *plan["color"])
            new_objects.append(obj)
            y -= size*1.25
        prepared.append((plan, new_objects))
    for number in sorted({plan["page"] for plan in plans}):
        page = pdf[number]
        objects = dict(enumerate(page.get_objects(max_depth=1)))
        for plan, new_objects in prepared:
            if plan["page"] != number:
                continue
            for key in plan["ids"]:
                obj = objects[key]
                page.remove_obj(obj)
                obj.close()
            for obj in new_objects:
                page.insert_obj(obj)
        page.gen_content()
        page.close()
    output = io.BytesIO()
    pdf.save(output, flags=raw.FPDF_NO_INCREMENTAL)
    raw.FPDFFont_Close(font)
    pdf.close()
    result = output.getvalue()
    check = api.PdfDocument(result)
    full_text, skill_text = "", []
    for page in check:
        textpage = page.get_textpage()
        full_text += normalized(textpage.get_text_range())
        if skill_terms:
            _, sections = skill_sections(layout(page, textpage, raw), page)
            skill_text.extend(section["text"] for section in sections)
        textpage.close()
        page.close()
    check.close()
    if any(normalized(change["after"]) not in full_text for change in exact):
        raise UnsafeEdit("The PDF did not retain every replacement correctly. The original has not been changed.")
    if skill_terms and (len(skill_text)!=1 or any(not re.search(term["pattern"], skill_text[0], re.IGNORECASE) for term in skill_terms)):
        raise UnsafeEdit("The PDF did not retain every technology correctly. The original has not been changed.")
    return result


if __name__ == "__main__":
    try:
        import pypdfium2 as api
        import pypdfium2.raw as raw
    except ImportError:
        sys.stderr.write(json.dumps({"status": 503, "error": "PDF editing is unavailable. Install requirements-pdf.txt using RESUME_PDF_PYTHON on the server."}))
        sys.exit(1)
    try:
        payload = json.loads(sys.stdin.buffer.read(15*1024*1024))
        if payload.get("operation") == "summary":
            sys.stdout.write(json.dumps(read_summary(payload, api, raw)))
        else:
            sys.stdout.buffer.write(edit(payload, api, raw))
    except UnsafeEdit as error:
        sys.stderr.write(json.dumps({"status": 422, "error": str(error)}))
        sys.exit(1)
    except Exception:
        sys.stderr.write(json.dumps({"status": 422, "error": "This PDF could not be edited safely. Scanned, encrypted, or unsupported layouts need an editable Word resume."}))
        sys.exit(1)
