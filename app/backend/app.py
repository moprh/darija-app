import os
import sys
from flask import Flask, request, jsonify, send_from_directory
from flask_cors import CORS

sys.path.insert(0, os.path.dirname(__file__))
import inference

FRONTEND_DIR = os.path.normpath(os.path.join(os.path.dirname(__file__), '..', 'frontend'))
MAX_AUDIO_BYTES = 25 * 1024 * 1024  # 25 MB

app = Flask(__name__)
CORS(app)


# ── Helpers ──────────────────────────────────────────────────────────────────

def _read_audio():
    """Extract and validate audio bytes from the request."""
    if 'audio' not in request.files:
        return None, (jsonify({"error": "Champ 'audio' manquant dans la requête"}), 400)
    f = request.files['audio']
    if not f.filename:
        return None, (jsonify({"error": "Fichier audio vide"}), 400)
    data = f.read()
    if len(data) > MAX_AUDIO_BYTES:
        return None, (jsonify({"error": "Fichier trop volumineux (max 25 Mo)"}), 413)
    return data, None


# ── Static frontend ───────────────────────────────────────────────────────────

@app.route('/')
def index():
    return send_from_directory(FRONTEND_DIR, 'index.html')


@app.route('/<path:filename>')
def static_files(filename):
    return send_from_directory(FRONTEND_DIR, filename)


# ── API endpoints ─────────────────────────────────────────────────────────────

@app.route('/transcribe', methods=['POST'])
def transcribe():
    """
    Input : multipart/form-data  { audio: <file> }
    Output: { latin: str, arabic: str }
    """
    audio_bytes, err = _read_audio()
    if err:
        return err

    try:
        latin = inference.transcribe(audio_bytes, mode="latin")
        arabic = inference.transcribe(audio_bytes, mode="arabic")
        return jsonify({"latin": latin, "arabic": arabic})
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route('/translate', methods=['POST'])
def translate():
    """
    Input : application/json  { text: str }
    Output: { french: str }
    """
    body = request.get_json(silent=True)
    if not body or 'text' not in body:
        return jsonify({"error": "Champ 'text' manquant dans le JSON"}), 400
    text = body['text'].strip()
    if not text:
        return jsonify({"error": "Texte vide"}), 400

    try:
        french = inference.translate_to_french(text)
        return jsonify({"french": french})
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route('/process', methods=['POST'])
def process():
    """
    Input : multipart/form-data  { audio: <file> }
    Output: { latin: str, arabic: str, french: str }
    Pipeline complet : audio → transcription (latin + arabe) → traduction FR
    """
    audio_bytes, err = _read_audio()
    if err:
        return err

    try:
        latin = inference.transcribe(audio_bytes, mode="latin")
        arabic = inference.transcribe(audio_bytes, mode="arabic")
        french = inference.translate_to_french(arabic)
        return jsonify({"latin": latin, "arabic": arabic, "french": french})
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


# ── Entry point ───────────────────────────────────────────────────────────────

def _preload_models():
    print("Chargement des modèles en cours…")
    inference._get_whisper_latin()
    print("  ✓ Whisper Latin")
    inference._get_whisper_arabic()
    print("  ✓ Whisper Arabic")
    inference._get_nllb()
    print("  ✓ NLLB (traduction)")
    print("Tous les modèles chargés, serveur prêt")


if __name__ == '__main__':
    _preload_models()
    app.run(host='0.0.0.0', port=5000, debug=False)
