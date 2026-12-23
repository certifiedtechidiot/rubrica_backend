"""Pure-Pillow helper for generating the sample handwritten exam sheet and cropping diagram boxes."""
import base64
import io
import json
import math
import os
import sys
from PIL import Image, ImageDraw, ImageFont


def load_font(size: int, italic: bool = False, bold: bool = False):
    candidates = []
    win_fonts = os.path.join(os.environ.get("WINDIR", "C:\\Windows"), "Fonts")
    if italic and bold:
        candidates += ["georgiab.ttf", "arialbi.ttf"]
    elif italic:
        candidates += ["georgiai.ttf", "ariali.ttf"]
    elif bold:
        candidates += ["georgiab.ttf", "arialbd.ttf"]
    candidates += ["georgia.ttf", "arial.ttf", "DejaVuSans.ttf"]
    for name in candidates:
        path = os.path.join(win_fonts, name)
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size=size)
            except Exception:
                pass
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def generate_sample_sheet(out_path: str):
    w, h = 1200, 1650
    img = Image.new("RGB", (w, h), "#fffdf7")
    draw = ImageDraw.Draw(img)

    # Blue horizontal ruled lines & pink margin
    for y in range(130, 1600, 52):
        draw.line([(0, y), (w, y)], fill="#dbeafe", width=2)
    draw.line([(110, 0), (110, h)], fill="#fda4af", width=3)

    f_hdr = load_font(34, italic=True, bold=True)
    f_body = load_font(30, italic=True)
    f_bold = load_font(26, bold=True)

    draw.text((135, 42), "Name: Aarav Verma    |    Mid-Term Test", fill="#1e293b", font=f_hdr)

    # Q1
    draw.text((40, 140), "Q1)", fill="#1d4ed8", font=f_body)
    draw.text((135, 140), "Solve: x^2 - 5x + 6 = 0", fill="#1d4ed8", font=f_body)
    draw.text((155, 192), "(x - 2)(x - 3) = 0", fill="#1d4ed8", font=f_body)
    draw.text((155, 244), "=> x = 2,  x = 3", fill="#1d4ed8", font=f_body)

    # Q2 with crossed-out line + sign mistake
    draw.text((40, 340), "Q2)", fill="#1d4ed8", font=f_body)
    draw.text((135, 340), "Solve: -2(x - 3) + 4 = 12", fill="#1d4ed8", font=f_body)
    draw.text((155, 392), "-2x - 5 + 4 = 12", fill="#64748b", font=f_body)
    draw.line([(148, 412), (410, 418)], fill="#1d4ed8", width=4)
    draw.text((155, 446), "-2x - 6 + 4 = 12", fill="#1d4ed8", font=f_body)
    draw.text((155, 498), "-2x - 2 = 12   =>   -2x = 14   =>   x = -7", fill="#1d4ed8", font=f_body)

    # Q3 + 30 deg inclined plane diagram inside [625, 110, 845, 535] normalized 0..1000
    draw.text((40, 610), "Q3)", fill="#1d4ed8", font=f_body)
    draw.text((135, 610), "m = 10 kg on 30 deg smooth inclined plane:", fill="#1d4ed8", font=f_body)

    ox, oy = 175, 1320
    draw.polygon([(ox, oy), (ox + 380, oy), (ox, oy - 220)], outline="#0f172a", width=4)
    draw.text((ox + 230, oy - 36), "30°", fill="#0f172a", font=f_bold)

    # Rotated block on slope
    angle = -math.atan2(220, 380)
    cx, cy = ox + 175, oy - 122
    corners = []
    for lx, ly in [(-45, -55), (45, -55), (45, 0), (-45, 0)]:
        rx = cx + lx * math.cos(angle) - ly * math.sin(angle)
        ry = cy + lx * math.sin(angle) + ly * math.cos(angle)
        corners.append((rx, ry))
    draw.polygon(corners, fill="#e2e8f0", outline="#1d4ed8", width=4)

    # Normal force N perpendicular up-right from block top
    nx0 = cx + 0 * math.cos(angle) - (-55) * math.sin(angle)
    ny0 = cy + 0 * math.sin(angle) + (-55) * math.cos(angle)
    nx1 = cx + 0 * math.cos(angle) - (-130) * math.sin(angle)
    ny1 = cy + 0 * math.sin(angle) + (-130) * math.cos(angle)
    draw.line([(nx0, ny0), (nx1, ny1)], fill="#059669", width=4)
    draw.text((nx1 + 10, ny1), "N", fill="#059669", font=f_bold)

    # Vertical mg downward
    draw.line([(ox + 190, oy - 120), (ox + 190, oy - 15)], fill="#dc2626", width=4)
    draw.text((ox + 202, oy - 48), "mg", fill="#dc2626", font=f_bold)

    draw.text((155, 1430), "Force along ramp: F = m g cos(30 deg)", fill="#1d4ed8", font=f_body)
    draw.text((155, 1490), "F = 10 x 9.8 x 0.866 = 84.87 N", fill="#1d4ed8", font=f_body)

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    img.save(out_path, format="PNG")


def crop_diagrams(payload: dict) -> dict:
    data_url = payload.get("imageDataUrl") or ""
    if "," in data_url:
        b64 = data_url.split(",", 1)[1]
    else:
        b64 = data_url
    raw = base64.b64decode(b64)
    img = Image.open(io.BytesIO(raw)).convert("RGB")
    w, h = img.size

    crops = []
    for box_item in payload.get("boxes") or []:
        box = box_item.get("box_2d") or [0, 0, 1000, 1000]
        ymin, xmin, ymax, xmax = [max(0.0, min(1000.0, float(v))) for v in box]
        sx = max(0, round((xmin / 1000.0) * w))
        sy = max(0, round((ymin / 1000.0) * h))
        ex = min(w, max(sx + 20, round((xmax / 1000.0) * w)))
        ey = min(h, max(sy + 20, round((ymax / 1000.0) * h)))

        cropped = img.crop((sx, sy, ex, ey))
        buf = io.BytesIO()
        cropped.save(buf, format="PNG")
        out_b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        crops.append(
            {
                "questionNumber": box_item.get("questionNumber", "Q?"),
                "page": box_item.get("page", 1),
                "label": box_item.get("label", "Diagram crop"),
                "box_2d": [ymin, xmin, ymax, xmax],
                "width": cropped.width,
                "height": cropped.height,
                "croppedBase64": out_b64,
                "croppedDataUrl": f"data:image/png;base64,{out_b64}",
            }
        )
    return {"imageWidth": w, "imageHeight": h, "crops": crops}


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "generate-sample":
        out = sys.argv[2]
        generate_sample_sheet(out)
        print(json.dumps({"ok": True, "path": out}))
    elif cmd == "crop":
        req = json.loads(sys.stdin.read() or "{}")
        print(json.dumps(crop_diagrams(req)))
    else:
        print(json.dumps({"error": "Unknown command"}))
        sys.exit(1)
