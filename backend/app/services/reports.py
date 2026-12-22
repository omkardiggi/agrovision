"""PDF report of one finished scan. Contains only stored results and checked knowledge entries."""
from __future__ import annotations

import io
from datetime import datetime, timezone
from xml.sax.saxutils import escape

from PIL import Image as PILImage
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Image, KeepTogether, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

GREEN, INK, LINE = colors.HexColor("#14532d"), colors.HexColor("#1f2933"), colors.HexColor("#d7dccf")
STATUS = {"agreed": "Both models agree", "resolved": "Models differed, settled by a validated rule", "single_model": "One model only", "uncertain": "Models differ, best match first"}
REASON = {"image_quality": "The photo is too dark, too bright, too small or too blurred to analyse.", "no_crop_found": "No leaf of a supported crop was found in this photo. AgroVision checks leaves only, not fruit, stems or insects."}
def _ranked(x: dict) -> list[str]:
    """Candidates of an area the models disagree on, the higher-scoring answer first."""
    def score(c):
        return max(x["detector_confidence"] if c == x["detector_label"] else 0, (x.get("classifier_confidence") or 0) if c == x.get("classifier_label") else 0)
    return sorted(x["candidates"], key=score, reverse=True)


WARNING = {"segmentation_conflicts_with_healthy_result": "The affected-area model marked tissue on leaves that the other models called healthy. Please check the plant yourself.",
           "needs_more_images_or_expert": "For a stronger result, take 2 or 3 more close-up photos of the affected leaves."}

_s = getSampleStyleSheet()
BODY = ParagraphStyle("b", parent=_s["BodyText"], fontSize=9.5, leading=13.5, textColor=INK)
SMALL = ParagraphStyle("s", parent=BODY, fontSize=8, leading=11, textColor=colors.HexColor("#52606d"))
H1 = ParagraphStyle("h1", parent=BODY, fontName="Helvetica-Bold", fontSize=19, leading=23, textColor=GREEN)
H2 = ParagraphStyle("h2", parent=BODY, fontName="Helvetica-Bold", fontSize=12.5, leading=16, spaceBefore=10, spaceAfter=4, textColor=GREEN)
H3 = ParagraphStyle("h3", parent=BODY, fontName="Helvetica-Bold", spaceBefore=5)


def _p(text, style=BODY):
    return Paragraph(escape(str(text)).encode("latin-1", "replace").decode("latin-1"), style)


def _pct(v, share=False):
    return "-" if v is None else f"{v * 100 if share else v:.1f}%"


def _table(rows, widths, header=True):
    t = Table([[c if hasattr(c, "wrap") else _p(c, SMALL if i or not header else H3) for c in r] for i, r in enumerate(rows)], colWidths=widths, repeatRows=int(header))
    t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LINEBELOW", (0, 0), (-1, -1), 0.4, LINE), ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3), ("LEFTPADDING", (0, 0), (-1, -1), 2)]))
    return t


def _picture(data: bytes):
    with PILImage.open(io.BytesIO(data)) as im:
        im = im.convert("RGB")
        im.thumbnail((1400, 1400))
        b = io.BytesIO()
        im.save(b, "JPEG", quality=82)
        k = min(170 * mm / im.width, 105 * mm / im.height)
        b.seek(0)
        return Image(b, im.width * k, im.height * k)


def _name(taxonomy, label):
    c = taxonomy["classes"].get(label)
    return c["display_name"] if c else label


def _full_name(taxonomy, label):
    """With the crop, so that early blight of tomato and of potato can be told apart."""
    c = taxonomy["classes"].get(label)
    return f"{c['crop'].replace('_', ' ').capitalize()} {c['display_name'].lower()}" if c else label


def _possible(scan: dict) -> list[str]:
    return sorted({d["label"] for i in scan["images"] if i["report"] for d in i["report"].get("possible", [])})


def _image_block(i: dict, data: bytes | None, n: int, taxonomy: dict) -> list:
    r, out = i["report"], [_p(f"Photo {n}", H2)]
    if data:
        out += [_picture(data), Spacer(1, 4)]
    if not r or r["status"] == "rejected":
        return out + [_p(REASON.get((r or {}).get("rejection_reason"), "This photo could not be analysed."))]
    if r["regions"]:
        rows = [["#", "Finding", "Detector", "Classifier", "Affected area in box", "Status"]]
        rows += [[x["id"] + 1, x["name"] if x["status"] != "uncertain" else "Best match: " + " / ".join(_full_name(taxonomy, c) for c in _ranked(x)[:2]), _pct(x["detector_confidence"], True), _pct(x["classifier_confidence"], True),
                  _pct(x.get("visible_affected_percent")), STATUS.get(x["status"], x["status"])] for x in r["regions"]]
        out += [_table(rows, [9 * mm, 58 * mm, 22 * mm, 22 * mm, 32 * mm, 31 * mm])]
    w = r["image_classification"]
    if w:
        out += [_p("Whole-photo classification", H3), _p("Closest matches: " + ", ".join(f"{_name(taxonomy, t['label'])} {_pct(t['confidence'], True)}" for t in w["top_k"]))]
    s = r["segmentation"]
    if s:
        out += [_p("Severity", H3), _p(f"{_pct(s['severity_percent'])} of the visible plant area is affected ({s['lesion_pixels']:,} of {s['plant_pixels']:,} plant pixels). The plant area itself is an estimate from colour, not from a trained model."
                                      if s["severity_percent"] is not None else "Not enough visible plant area to measure severity.")]
    out += [_p("Note: " + WARNING[x], SMALL) for x in r["warnings"] if x in WARNING]
    return out


SPRAY_NOTE = {
    "approved": "Approved in India for this disease:", "leaf_spot": "Approved for leaf spots on tomato (target spot is not named on the list):",
    "none": "No spray is approved in India for this disease by name. Ask your Krishi Vigyan Kendra or agriculture officer.",
    "virus": "No spray can cure a virus. Pull out and destroy sick plants, and wash hands and tools.",
    "vector": "No spray cures sick plants. These approved sprays kill the whitefly that spreads the virus:",
    "antibiotic": "The only product listed for this in India is streptomycin + tetracycline (40 to 100 ppm, on seedlings only). It is also a medicine for people and the government has proposed to ban it on crops. Ask your Krishi Vigyan Kendra first.",
    "chilli": "Approved on chilli for bacterial leaf spot. Check that the label also names capsicum:",
    "cucurbit": "Approved on cucumber, watermelon or cucurbits. Check that the label names your crop:",
}
BASIS = {"ha": "per hectare: {amount} in {water} L of water", "tree": "per tree: {amount} in {water} L of water", "conc": "strength {amount} in the spray"}


def _sprays(c: dict) -> list[str]:
    """The approved uses from the Central Insecticides Board list, one line each."""
    out = [SPRAY_NOTE[c["note"]]] if c.get("note") in SPRAY_NOTE else []
    for s in c.get("sprays") or []:
        wait = f"; stop {s['wait_days']} days before harvest" if s.get("wait_days") else ""
        out.append(f"- {s['product']}: {s['per_litre']} {s['unit']} per litre of water ({BASIS[s['basis']].format(amount=s['amount'], water=s['water_l'])}){wait}")
    return out


def _knowledge_block(e: dict) -> list:
    out = [_p(e["disease_name"] + (f" ({e['scientific_name']})" if e.get("scientific_name") else ""), H2)]
    for title, key in (("Symptoms", "symptoms"), ("How it spreads", "transmission"), ("Favourable conditions", "environment"), ("Crop management", "cultural"), ("Organic options", "organic"), ("Prevention", "prevention")):
        v = e.get(key)
        if v:
            out.append(KeepTogether([_p(title, H3)] + [_p(("- " if isinstance(v, list) else "") + x) for x in (v if isinstance(v, list) else [v])]))
    out += [_p("Pesticides", H3)] + [_p(x) for x in _sprays(e["chemical"])] + [_p(e["chemical"]["text"], SMALL), _p("Sources", H3)]
    return out + [_p(f"{s['publisher']}: {s['title']}. {s['url']}", SMALL) for s in e["sources"]]


def _footer(canvas, doc):
    canvas.saveState()
    canvas.setFont("Helvetica", 7.5)
    canvas.setFillColor(colors.HexColor("#52606d"))
    canvas.drawString(18 * mm, 10 * mm, "AgroVision AI. Computer analysis of photos; not a laboratory diagnosis. Confirm before you treat a field.")
    canvas.drawRightString(A4[0] - 18 * mm, 10 * mm, f"Page {doc.page}")
    canvas.restoreState()


SUPPORT = {"both_models": "both models agree", "validated_rule": "settled by a tested rule", "detector_only": "one model only", "classifier_only": "one model only"}


def _found(scan: dict) -> dict[str, str]:
    """Each disease with the strongest support it has in any photo."""
    out: dict[str, str] = {}
    for d in (d for i in scan["images"] if i["report"] for d in i["report"].get("diseases", [])):
        a, b = d.get("agreement", "classifier_only"), out.get(d["label"])
        out[d["label"]] = a if b is None else min(a, b, key=list(SUPPORT).index)
    return dict(sorted(out.items()))


def build(scan: dict, images: dict[int, bytes], taxonomy: dict) -> bytes:
    labels = _found(scan)
    maybe = [] if labels else _possible(scan)
    facts = [["Scan", str(scan["id"])], ["Photos taken or uploaded", f"{scan['captured_at']:%d %b %Y, %H:%M} UTC"], ["Farm", scan.get("farm_name") or "Not linked to a farm"],
             ["Location", f"{scan['lat']:.5f}, {scan['lon']:.5f}" if scan.get("lat") is not None else "Not recorded"], ["Crop stated by the user", scan.get("stated_crop") or "Not stated"],
             ["Models used", ", ".join(f"{k} {v}" for k, v in scan["model_versions"].items()) or "-"], ["Report created", f"{datetime.now(timezone.utc):%d %b %Y, %H:%M} UTC"]]
    story = [_p("Crop scan report", H1), Spacer(1, 4), _table(facts, [48 * mm, 126 * mm], header=False), _p("Result", H2),
             _p("Diseases found: " + ", ".join(f"{_name(taxonomy, x)} ({SUPPORT[a]})" for x, a in labels.items()) if labels else "No disease was confirmed in these photos. This does not prove that the crop is healthy.")]
    if maybe:
        story.append(_p("Possibly, not confirmed: " + ", ".join(_full_name(taxonomy, x) for x in maybe) + ". The models point to this but are not sure. Compare the leaves with the description at the end, "
                        "take two or three more close-up photos, or ask an agriculture officer."))
    for n, i in enumerate(scan["images"], 1):
        story += _image_block(i, images.get(i["position"]), n, taxonomy)
    if labels or maybe:
        story.append(PageBreak())
        for x in labels or maybe:
            story += _knowledge_block(scan["knowledge"][x]) if x in scan["knowledge"] else [_p(_name(taxonomy, x), H2), _p("There is no source-checked information for this disease yet. Please ask your local Krishi Vigyan Kendra or agriculture officer.")]
    b = io.BytesIO()
    SimpleDocTemplate(b, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm, bottomMargin=18 * mm, title="AgroVision crop scan report", author="AgroVision AI").build(story, onFirstPage=_footer, onLaterPages=_footer)
    return b.getvalue()
