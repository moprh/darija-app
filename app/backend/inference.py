import os
import io
import torch
import numpy as np
from transformers import WhisperProcessor, WhisperForConditionalGeneration
from transformers import AutoTokenizer, AutoModelForSeq2SeqLM

WHISPER_LATIN_MODEL_PATH = os.environ.get("WHISPER_LATIN_MODEL", "models/whisper-darija-latin")
WHISPER_ARABIC_MODEL_PATH = os.environ.get("WHISPER_ARABIC_MODEL", "models/whisper-darija-arabic")
NLLB_MODEL_PATH = os.environ.get("NLLB_MODEL", "facebook/nllb-200-distilled-600M")

DEVICE = "cuda" if torch.cuda.is_available() else "cpu"

_models = {}


def _get_whisper_latin():
    if "whisper_latin" not in _models:
        processor = WhisperProcessor.from_pretrained(WHISPER_LATIN_MODEL_PATH)
        model = WhisperForConditionalGeneration.from_pretrained(WHISPER_LATIN_MODEL_PATH).to(DEVICE)
        model.eval()
        _models["whisper_latin"] = (processor, model)
    return _models["whisper_latin"]


def _get_whisper_arabic():
    if "whisper_arabic" not in _models:
        print(f"[DEBUG] Chargement modèle Arabic depuis : {WHISPER_ARABIC_MODEL_PATH}")

        # Vérifie si le dossier local contient les fichiers de tokenizer
        tokenizer_files = ["tokenizer.json", "vocab.json", "merges.txt", "tokenizer_config.json"]
        has_tokenizer = any(
            os.path.isfile(os.path.join(WHISPER_ARABIC_MODEL_PATH, f))
            for f in tokenizer_files
        )
        if has_tokenizer:
            print(f"[DEBUG] Tokenizer trouvé dans {WHISPER_ARABIC_MODEL_PATH}")
            processor = WhisperProcessor.from_pretrained(WHISPER_ARABIC_MODEL_PATH)
        else:
            print(f"[DEBUG] Tokenizer absent dans {WHISPER_ARABIC_MODEL_PATH}, "
                  f"fallback sur openai/whisper-small")
            processor = WhisperProcessor.from_pretrained("openai/whisper-small")

        print(f"[DEBUG] Chargement des poids depuis : {WHISPER_ARABIC_MODEL_PATH}")
        model = WhisperForConditionalGeneration.from_pretrained(WHISPER_ARABIC_MODEL_PATH).to(DEVICE)
        model.eval()
        print(f"[DEBUG] Modèle Arabic chargé — config : {model.config.model_type}, "
              f"vocab_size={model.config.vocab_size}")

        _models["whisper_arabic"] = (processor, model)
    return _models["whisper_arabic"]


def _get_nllb():
    if "nllb" not in _models:
        tokenizer = AutoTokenizer.from_pretrained(NLLB_MODEL_PATH, src_lang="ary_Arab")
        model = AutoModelForSeq2SeqLM.from_pretrained(NLLB_MODEL_PATH).to(DEVICE)
        model.eval()
        _models["nllb"] = (tokenizer, model)
    return _models["nllb"]


def load_audio_from_bytes(audio_bytes):
    """Load audio bytes to a 16 kHz mono float32 numpy array."""
    import librosa

    buf = io.BytesIO(audio_bytes)
    audio, sr = librosa.load(buf, sr=16000, mono=True)
    return audio


def transcribe(audio_bytes, mode="arabic"):
    """
    Transcribe Darija audio.
    mode='arabic'  -> Arabic script (forces arabic language on Whisper)
    mode='latin'   -> Latin/romanized output (relies on model auto-detection
                      or a fine-tuned model set via WHISPER_LATIN_MODEL)
    """
    audio = load_audio_from_bytes(audio_bytes)

    if mode == "arabic":
        processor, model = _get_whisper_arabic()
        inputs = processor(audio, sampling_rate=16000, return_tensors="pt").to(DEVICE)
        print(f"[DEBUG] input_features shape : {inputs['input_features'].shape}")
        with torch.no_grad():
            generated_ids = model.generate(
                inputs["input_features"],
                language="arabic",
                task="transcribe",
                max_new_tokens=225,
            )
        print(f"[DEBUG] generated_ids shape : {generated_ids.shape}")
        print(f"[DEBUG] generated_ids (raw) : {generated_ids}")
        decoded_raw = processor.batch_decode(generated_ids, skip_special_tokens=False)
        print(f"[DEBUG] décodage (avec tokens spéciaux) : {decoded_raw}")
        decoded = processor.batch_decode(generated_ids, skip_special_tokens=True)
        print(f"[DEBUG] décodage final : {decoded}")
        return decoded[0].strip()

    else:
        processor, model = _get_whisper_latin()
        inputs = processor(audio, sampling_rate=16000, return_tensors="pt").to(DEVICE)
        with torch.no_grad():
            generated_ids = model.generate(
                inputs["input_features"],
                language=None,
                task="transcribe",
                max_new_tokens=225,
            )
        return processor.batch_decode(generated_ids, skip_special_tokens=True)[0].strip()


def translate_to_french(darija_arabic_text):
    """Translate Darija (Arabic script, ary_Arab) to French (fra_Latn) via NLLB."""
    tokenizer, model = _get_nllb()

    inputs = tokenizer(darija_arabic_text, return_tensors="pt", padding=True).to(DEVICE)

    try:
        fra_token_id = tokenizer.lang_code_to_id["fra_Latn"]
    except (AttributeError, KeyError):
        fra_token_id = tokenizer.convert_tokens_to_ids("fra_Latn")

    with torch.no_grad():
        generated_ids = model.generate(
            **inputs,
            forced_bos_token_id=fra_token_id,
            max_new_tokens=512,
            num_beams=4,
        )

    return tokenizer.batch_decode(generated_ids, skip_special_tokens=True)[0].strip()
