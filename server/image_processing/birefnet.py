from pathlib import Path
from io import BytesIO

import numpy as np
import onnxruntime as ort

from PIL import Image, ImageOps


MODEL_PATH = (
    Path(__file__).resolve().parents[1]
    / "models"
    / "birefnet"
    / "model_fp32.onnx"
)

MODEL_SIZE = 1024

_session = None


def get_birefnet_session():
    global _session

    if _session is None:
        if not MODEL_PATH.is_file():
            raise FileNotFoundError(
                f"BiRefNet model not found: {MODEL_PATH}"
            )

        _session = ort.InferenceSession(
            str(MODEL_PATH),
            providers=["CPUExecutionProvider"]
        )

    return _session


def generate_birefnet_mask(image_bytes: bytes) -> Image.Image:
    """
    Generate a soft foreground mask using BiRefNet.

    White (255) = Preserve product.
    Black (0) = Remove background.

    Original image is never modified.
    """

    session = get_birefnet_session()

    with Image.open(BytesIO(image_bytes)) as source:
        original = source.convert("RGB")

    original_width, original_height = original.size

    if original_width <= 0 or original_height <= 0:
        raise ValueError("Invalid original image dimensions.")

    # Resize proportionally without cropping or stretching.
    resized = ImageOps.contain(
        original,
        (MODEL_SIZE, MODEL_SIZE),
        method=Image.Resampling.LANCZOS
    )

    resized_width, resized_height = resized.size

    # Keep the complete image inside a square canvas.
    canvas = Image.new(
        "RGB",
        (MODEL_SIZE, MODEL_SIZE),
        (255, 255, 255)
    )

    offset_x = (MODEL_SIZE - resized_width) // 2
    offset_y = (MODEL_SIZE - resized_height) // 2

    canvas.paste(resized, (offset_x, offset_y))

    # Convert image to normalized FP32 tensor.
    image_array = np.asarray(
        canvas,
        dtype=np.float32
    ) / 255.0

    mean = np.array(
        [0.485, 0.456, 0.406],
        dtype=np.float32
    )

    std = np.array(
        [0.229, 0.224, 0.225],
        dtype=np.float32
    )

    image_array = (image_array - mean) / std

    input_tensor = np.transpose(
        image_array,
        (2, 0, 1)
    )[None, ...]

    input_name = session.get_inputs()[0].name
    output_name = session.get_outputs()[0].name

    # Run BiRefNet inference.
    output = session.run(
        [output_name],
        {input_name: input_tensor}
    )[0]

    logits = np.asarray(output, dtype=np.float32).squeeze()

    if logits.shape != (MODEL_SIZE, MODEL_SIZE):
        raise ValueError(
            f"Unexpected BiRefNet output shape: {logits.shape}"
        )

    # Model returns raw logits, so apply sigmoid.
    logits = np.clip(logits, -80.0, 80.0)
    probabilities = 1.0 / (1.0 + np.exp(-logits))

    # Remove only the padding introduced during preprocessing.
    mask_array = probabilities[
        offset_y:offset_y + resized_height,
        offset_x:offset_x + resized_width
    ]

    if mask_array.shape != (resized_height, resized_width):
        raise ValueError("Could not correctly remove model padding.")

    # Restore the mask to the original image dimensions.
    mask_image = Image.fromarray(
        np.clip(mask_array * 255.0, 0, 255).astype(np.uint8),
        mode="L"
    )

    if mask_image.size != (original_width, original_height):
        mask_image = mask_image.resize(
            (original_width, original_height),
            Image.Resampling.LANCZOS
        )

    return mask_image
