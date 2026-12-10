
import io
import os
import uuid
import re
from pathlib import Path

from fastapi import APIRouter, UploadFile, File, HTTPException, Depends
from fastapi.responses import StreamingResponse, FileResponse
from PIL import Image, UnidentifiedImageError
from rembg import remove, new_session

from auth.security import get_current_user

router = APIRouter(
    prefix="/api/images",
    tags=["Image Processing"]
)

# Allowed image formats
ALLOWED_FORMATS = {"JPEG", "PNG", "WEBP"}

# Maximum upload size: 15 MB
MAX_FILE_SIZE = 15 * 1024 * 1024

# Model session is initialized once and reused
model_session = None


def get_model_session():
    global model_session

    if model_session is None:
        model_session = new_session("u2net")

    return model_session


@router.post("/remove-background")
async def remove_background(
    file: UploadFile = File(...),
    user_id: str = Depends(get_current_user)
):
    if not file.content_type or not file.content_type.startswith("image/"):
        raise HTTPException(
            status_code=400,
            detail="Please upload a valid image."
        )

    try:
        image_bytes = await file.read(MAX_FILE_SIZE + 1)

        if not image_bytes:
            raise HTTPException(
                status_code=400,
                detail="Uploaded image is empty."
            )

        if len(image_bytes) > MAX_FILE_SIZE:
            raise HTTPException(
                status_code=413,
                detail="Image size must be 15 MB or less."
            )

        try:
            original_image = Image.open(io.BytesIO(image_bytes))
            original_image.verify()

            original_image = Image.open(io.BytesIO(image_bytes))
            original_image.load()

        except (UnidentifiedImageError, OSError):
            raise HTTPException(
                status_code=400,
                detail="Invalid or corrupted image."
            )

        if original_image.format not in ALLOWED_FORMATS:
            raise HTTPException(
                status_code=400,
                detail="Only JPG, PNG and WEBP images are supported."
            )

        # Convert to RGB/RGBA before processing
        if original_image.mode not in ("RGB", "RGBA"):
            original_image = original_image.convert("RGBA")

        input_buffer = io.BytesIO()
        original_image.save(input_buffer, format="PNG")

        # Remove background using local U2-Net model
        session = get_model_session()

        output_bytes = remove(
            input_buffer.getvalue(),
            session=session
        )

        # Validate processed output
        processed_image = Image.open(
            io.BytesIO(output_bytes)
        ).convert("RGBA")

        output_buffer = io.BytesIO()

        processed_image.save(
            output_buffer,
            format="PNG",
            optimize=True
        )

        output_buffer.seek(0)

        return StreamingResponse(
            output_buffer,
            media_type="image/png",
            headers={
                "Content-Disposition": 'attachment; filename="pixora-transparent.png"',
                "X-User-ID": str(user_id),
                "X-Image-Width": str(processed_image.width),
                "X-Image-Height": str(processed_image.height)
            }
        )

    except HTTPException:
        raise

    except Exception as error:
        print("Background removal error:", str(error))

        raise HTTPException(
            status_code=500,
            detail="Background removal failed. Please try again."
        )

    finally:
        await file.close()


@router.post("/upload-original")
async def upload_original(
    file: UploadFile = File(...),
    user_id: str = Depends(get_current_user)
):
    # Validate authenticated user ID
    if not re.fullmatch(r"[a-fA-F0-9]{24}", str(user_id)):
        raise HTTPException(
            status_code=401,
            detail="Invalid user ID."
        )

    try:
        # Read original file without modifying its bytes
        image_bytes = await file.read(MAX_FILE_SIZE + 1)

        if not image_bytes:
            raise HTTPException(
                status_code=400,
                detail="Uploaded image is empty."
            )

        if len(image_bytes) > MAX_FILE_SIZE:
            raise HTTPException(
                status_code=413,
                detail="Image size must be 15 MB or less."
            )

        # Verify the actual image format
        try:
            image = Image.open(io.BytesIO(image_bytes))
            image.verify()

            image = Image.open(io.BytesIO(image_bytes))
            image.load()

        except (UnidentifiedImageError, OSError):
            raise HTTPException(
                status_code=400,
                detail="Invalid or corrupted image."
            )

        if image.format not in ALLOWED_FORMATS:
            raise HTTPException(
                status_code=400,
                detail="Only JPG, PNG and WEBP images are supported."
            )

        width, height = image.size
        image_format = image.format

        extensions = {
            "JPEG": ".jpg",
            "PNG": ".png",
            "WEBP": ".webp"
        }

        # Generate a unique ID for every upload
        image_id = uuid.uuid4().hex

        # Separate folder for each authenticated user
        original_folder = (
            Path(__file__).resolve().parent.parent
            / "uploads"
            / "originals"
            / str(user_id)
        )

        original_folder.mkdir(
            parents=True,
            exist_ok=True
        )

        original_path = (
            original_folder
            / f"{image_id}{extensions[image_format]}"
        )

        # Exclusive creation: never overwrite an existing file
        with open(original_path, "xb") as original_file:
            original_file.write(image_bytes)

        # Read-only protection against accidental application writes
        os.chmod(original_path, 0o444)

        return {
            "message": "Original image safely stored.",
            "image_id": image_id,
            "format": image_format,
            "width": width,
            "height": height,
            "size_bytes": len(image_bytes),
            "original_preserved": True
        }

    except HTTPException:
        raise

    except Exception as error:
        print("Original upload error:", str(error))

        raise HTTPException(
            status_code=500,
            detail="Could not safely store original image."
        )

    finally:
        await file.close()

@router.get("/original/{image_id}")
async def get_original_image(
    image_id: str,
    user_id: str = Depends(get_current_user)
):
    # Validate user ID
    if not re.fullmatch(r"[a-fA-F0-9]{24}", str(user_id)):
        raise HTTPException(
            status_code=401,
            detail="Invalid user ID."
        )

    # Validate image ID
    if not re.fullmatch(r"[a-fA-F0-9]{32}", image_id):
        raise HTTPException(
            status_code=400,
            detail="Invalid image ID."
        )

    # Only search inside the authenticated user's folder
    original_folder = (
        Path(__file__).resolve().parent.parent
        / "uploads"
        / "originals"
        / str(user_id)
    )

    matching_files = list(
        original_folder.glob(f"{image_id}.*")
    )

    if len(matching_files) != 1:
        raise HTTPException(
            status_code=404,
            detail="Original image not found."
        )

    original_path = matching_files[0]

    if not original_path.is_file():
        raise HTTPException(
            status_code=404,
            detail="Original image not found."
        )

    media_types = {
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp"
    }

    media_type = media_types.get(
        original_path.suffix.lower()
    )

    if not media_type:
        raise HTTPException(
            status_code=400,
            detail="Unsupported image format."
        )

    return FileResponse(
        path=original_path,
        media_type=media_type,
        filename=original_path.name
    )
