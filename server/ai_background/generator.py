import argparse
import secrets
import subprocess
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parents[1]
OUTPUT_DIR = BASE_DIR / "ai_background" / "generated"

MODEL_ID = "AbstractFramework/flux.2-klein-4b-4bit"
MLXGEN_BIN = BASE_DIR / "ai_venv" / "bin" / "mlxgen"

PROMPT = (
    "Minimal premium ecommerce product photography background, "
    "empty seamless pure white studio cyclorama, almost entirely white, "
    "extremely subtle soft cool-white gradient, "
    "gentle diffused studio lighting, "
    "very faint natural floor shading, "
    "clean high-key commercial photography, "
    "empty background, no product, no objects, no props, "
    "no text, no patterns, no decorations"
)


def generate_background(seed: int, output_path: Path):
    if not MLXGEN_BIN.is_file():
        raise RuntimeError("MLXGen executable not found in ai_venv.")

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    command = [
        str(MLXGEN_BIN),
        "generate",
        "--model", MODEL_ID,
        "--task", "text-to-image",
        "--prompt", PROMPT,
        "--width", "512",
        "--height", "512",
        "--steps", "4",
        "--seed", str(seed),
        "--low-ram",
        "--output", str(output_path),
    ]

    print(f"Generating background with seed: {seed}", flush=True)

    subprocess.run(command, cwd=BASE_DIR, check=True)

    if not output_path.is_file():
        raise RuntimeError("FLUX did not create the output image.")

    print(f"BACKGROUND_SAVED={output_path}", flush=True)
    return output_path


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--seed", type=int, default=None)
    parser.add_argument("--output", type=str, required=True)
    args = parser.parse_args()

    seed = args.seed if args.seed is not None else secrets.randbelow(2**31)
    output_path = Path(args.output)

    if not output_path.is_absolute():
        output_path = BASE_DIR / output_path

    generate_background(seed, output_path)
