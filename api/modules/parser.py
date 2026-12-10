import io
import re
import html
import zipfile
import xml.etree.ElementTree as ET
from pdfminer.high_level import extract_text


class ResumeParser:
    """Parses PDF, DOCX, and plain-text resumes using lightweight stdlib + pdfminer."""

    def parse_file(self, file_bytes: bytes, filename: str = "") -> dict:
        ext = (filename or "").lower().rsplit(".", 1)[-1] if "." in (filename or "") else "pdf"
        if ext == "docx":
            return self.parse_docx(file_bytes)
        if ext in ("txt", "md"):
            raw = file_bytes.decode("utf-8", errors="ignore")
            return self._build_parsed_result(raw, page_count=1, has_tables=False)
        return self.parse_pdf(file_bytes)

    def parse_pdf(self, file_bytes: bytes) -> dict:
        try:
            text = extract_text(io.BytesIO(file_bytes))
            return self._build_parsed_result(text, page_count=1)
        except Exception as e:
            raise Exception(f"PDF Parsing Error: {str(e)}")

    def parse_docx(self, file_bytes: bytes) -> dict:
        try:
            with zipfile.ZipFile(io.BytesIO(file_bytes)) as zf:
                if "word/document.xml" not in zf.namelist():
                    raise Exception("Invalid DOCX archive: missing word/document.xml")
                xml_bytes = zf.read("word/document.xml")
            root = ET.fromstring(xml_bytes)
            ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
            lines = []
            for p in root.findall(".//w:p", ns):
                texts = [t.text for t in p.findall(".//w:t", ns) if t.text]
                line = "".join(texts).strip()
                if not line:
                    continue
                # Preserve Word list items as bullet lines for NLP extraction
                is_list = p.find(".//w:numPr", ns) is not None
                if is_list and not line.startswith(("•", "-", "*", "–", "▪")):
                    line = f"- {line}"
                lines.append(line)
            has_tables = bool(root.findall(".//w:tbl", ns))
            return self._build_parsed_result("\n".join(lines), page_count=1, has_tables=has_tables)
        except Exception as e:
            raise Exception(f"DOCX Parsing Error: {str(e)}")

    def _build_parsed_result(self, text: str, page_count: int = 1, has_tables: bool | None = None) -> dict:
        clean_text = self._clean_text(text)
        sections = self._detect_sections(clean_text)
        formatting = self._check_formatting(text)
        word_count = len(clean_text.split())
        if has_tables is None:
            has_tables = "  " in clean_text or "\t" in clean_text
        return {
            "text": clean_text,
            "sections": sections,
            "formatting_issues": formatting,
            "page_count": page_count,
            "word_count": word_count,
            "has_tables": has_tables,
            "has_images": False,
        }

    def _clean_text(self, text: str) -> str:
        text = text.replace("\x00", "")
        text = re.sub(r"\n\s*\n", "\n", text)
        return text.strip()

    def _detect_sections(self, text: str) -> dict:
        sections = {}
        headers = {
            "experience": ["experience", "work history", "employment"],
            "education": ["education", "academic", "qualifications"],
            "skills": ["skills", "technical skills", "competencies"],
            "projects": ["projects", "personal projects", "key projects"],
            "summary": ["summary", "profile", "objective"],
        }

        current_section = "intro"
        section_content = []

        for line in text.splitlines():
            line_lower = line.lower().strip()
            found_header = False
            for sec, keywords in headers.items():
                if any(k == line_lower for k in keywords) or (
                    len(line_lower) < 20 and any(k in line_lower for k in keywords)
                ):
                    sections[current_section] = "\n".join(section_content)
                    current_section = sec
                    section_content = []
                    found_header = True
                    break

            if not found_header:
                section_content.append(line)

        sections[current_section] = "\n".join(section_content)
        return sections

    def _check_formatting(self, raw_text: str) -> list[str]:
        issues = []
        if len(raw_text.strip()) < 100:
            issues.append("Low text density (Resume might be an image/scan)")
        return issues


def build_docx_bytes(title: str, bullets: list[str], summary: str = "") -> bytes:
    """Generate an ATS-friendly .docx Word file using stdlib zipfile + OpenXML."""
    def _p(text: str, bold: bool = False, size_half_pt: int = 22) -> str:
        b_tag = "<w:b/>" if bold else ""
        return (
            f"<w:p><w:r><w:rPr>{b_tag}<w:sz w:val=\"{size_half_pt}\"/></w:rPr>"
            f"<w:t xml:space=\"preserve\">{html.escape(text)}</w:t></w:r></w:p>"
        )

    paragraphs = [_p(title or "Tailored Resume", bold=True, size_half_pt=32)]
    if summary.strip():
        paragraphs.append(_p("PROFESSIONAL SUMMARY", bold=True, size_half_pt=24))
        paragraphs.append(_p(summary.strip(), bold=False, size_half_pt=21))

    paragraphs.append(_p("EXPERIENCE HIGHLIGHTS", bold=True, size_half_pt=24))
    for b in bullets:
        clean = re.sub(r"^[•\-\*–▪]\s*", "", b).strip()
        if clean:
            paragraphs.append(_p(f"• {clean}", bold=False, size_half_pt=21))

    document_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{''.join(paragraphs)}<w:sectPr/></w:body></w:document>"
    )

    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/word/document.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        "</Types>"
    )

    rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
        'Target="word/document.xml"/>'
        "</Relationships>"
    )

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", rels)
        zf.writestr("word/document.xml", document_xml)
    return buf.getvalue()
