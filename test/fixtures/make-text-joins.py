import sys
def build(stream, out):
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
        b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
    ]
    data = b"%PDF-1.4\n"
    offs = []
    for i, o in enumerate(objs, 1):
        offs.append(len(data))
        data += b"%d 0 obj\n" % i + o + b"\nendobj\n"
    x = len(data)
    data += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
    for o in offs: data += b"%010d 00000 n \n" % o
    data += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, x)
    open(out, "wb").write(data)

lines = [
  b"BT /F1 11 Tf 72 720 Td (This page tests how text items are joined) Tj ET",
  # word split across a font change: "Intro" regular + "duction" bold, no gap
  b"BT /F1 11 Tf 72 700 Td (Intro) Tj /F2 11 Tf (duction) Tj /F1 11 Tf ( to the method) Tj ET",
  # two words drawn as separate items with a visible gap and no space character
  b"BT /F1 11 Tf 72 680 Td (Deep) Tj ET BT /F1 11 Tf 105 680 Td (learning) Tj ET",
  # a body sentence that starts with a number and a lowercase word
  b"BT /F1 11 Tf 72 660 Td (2 the result was positive in every run we tried) Tj ET",
  b"BT /F1 11 Tf 72 640 Td (and the remaining body text continues here as usual) Tj ET",
  b"BT /F1 11 Tf 72 620 Td (more ordinary body text so the median font is the body) Tj ET",
  # a body sentence that starts with "Part of"
  b"BT /F1 11 Tf 72 610 Td (Part of the data was held out for testing purposes only) Tj ET",
  # a real numbered heading
  b"BT /F1 11 Tf 72 590 Td (3 Results) Tj ET",
  b"BT /F1 11 Tf 72 570 Td (Part II Applications) Tj ET",
]
# Regenerate with: python3 test/fixtures/make-text-joins.py test/fixtures/text-joins.pdf
build(b"\n".join(lines), sys.argv[1])
