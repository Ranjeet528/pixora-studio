
from pathlib import Path
from PIL import Image
import uuid
from PIL import ImageDraw
import os


# Project root directory
BASE_DIR = Path(__file__).resolve().parents[2]

# Separate mask storage directory
MASKS_DIR = BASE_DIR / "uploads" / "masks"


def get_user_mask_folder(user_id: str) -> Path:
    """
    Return a separate mask folder for each authenticated user.
    """
    user_folder = MASKS_DIR / str(user_id)
    user_folder.mkdir(parents=True, exist_ok=True)

    return user_folder


def create_mask_id() -> str:
    """
    Generate a unique ID for every mask.
    """
    return uuid.uuid4().hex


def save_mask(mask: Image.Image, user_id: str) -> str:
    """
    Save a mask separately without modifying the original image.
    """
    if mask.mode != "L":
        mask = mask.convert("L")

    mask_id = create_mask_id()

    user_folder = get_user_mask_folder(user_id)

    mask_path = user_folder / f"{mask_id}.png"

    # Exclusive creation prevents accidental overwriting.
    with open(mask_path, "xb") as mask_file:
        mask.save(mask_file, format="PNG")

    return mask_id


def apply_brush_stroke(
    mask_path: Path,
    points: list[tuple[int, int]],
    brush_size: int,
    action: str
):
    """
    Apply restore or remove brush to a mask only.
    Original product image is never modified.
    """

    if not mask_path.is_file():
        raise FileNotFoundError("Mask not found.")

    if action not in ("restore", "remove"):
        raise ValueError("Invalid brush action.")

    if not points:
        raise ValueError("Brush points are required.")

    with Image.open(mask_path) as source:
        mask = source.convert("L")

    width, height = mask.size

    # White = restore product; Black = remove background.
    brush_color = 255 if action == "restore" else 0

    draw = ImageDraw.Draw(mask)

    # Draw a continuous brush stroke.
    if len(points) == 1:
        x, y = points[0]
        draw.ellipse(
            (
                x - brush_size // 2,
                y - brush_size // 2,
                x + brush_size // 2,
                y + brush_size // 2
            ),
            fill=brush_color
        )
    else:
        draw.line(
            points,
            fill=brush_color,
            width=brush_size,
            joint="curve"
        )

        # Round brush ends.
        radius = brush_size // 2

        for x, y in (points[0], points[-1]):
            draw.ellipse(
                (x-radius, y-radius, x+radius, y+radius),
                fill=brush_color
            )

    # Save safely using a temporary file.
    temp_path = mask_path.with_name(
        f".{mask_path.stem}.{uuid.uuid4().hex}.tmp.png"
    )

    try:
        mask.save(temp_path, format="PNG")
        os.replace(temp_path, mask_path)
    finally:
        if temp_path.exists():
            temp_path.unlink()

    return width, height
