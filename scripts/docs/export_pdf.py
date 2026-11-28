"""Xuất báo cáo HTML trong docs/reports/ ra PDF bằng Microsoft Edge (headless).

Nguồn chính của báo cáo là file HTML (đã gồm ảnh nhúng); script này CHỈ chuyển sang PDF,
không sinh lại nội dung, nên không ghi đè phần đã chỉnh sửa.

Cách dùng (chạy từ thư mục gốc dự án):
    python scripts/docs/export_pdf.py                       # báo cáo Mốc 1
    python scripts/docs/export_pdf.py docs/reports/xxx.html # file khác
"""
import os
import subprocess
import sys

DEFAULT = "docs/reports/milestone-1-analysis-design.html"
EDGE_PATHS = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
]


def main():
    html_file = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else DEFAULT)
    if not os.path.exists(html_file):
        sys.exit(f"Không thấy file: {html_file}")
    pdf_file = os.path.splitext(html_file)[0] + ".pdf"
    edge = next((p for p in EDGE_PATHS if os.path.exists(p)), None)
    if not edge:
        sys.exit("Không tìm thấy Microsoft Edge")

    url = "file:///" + html_file.replace(os.sep, "/")
    subprocess.run(
        [edge, "--headless", "--disable-gpu", "--no-pdf-header-footer", f"--print-to-pdf={pdf_file}", url],
        capture_output=True, text=True,
    )
    if os.path.exists(pdf_file):
        print(f"OK: {pdf_file} ({os.path.getsize(pdf_file)} bytes)")
    else:
        sys.exit("Không tạo được PDF")


if __name__ == "__main__":
    main()
