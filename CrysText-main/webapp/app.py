import os
import re
import json
import datetime
import zipfile
from pathlib import Path
from flask import Flask, request, jsonify, render_template, send_from_directory

# Try importing PyTorch and Pymatgen
try:
    import torch
    TORCH_AVAILABLE = True
except ImportError:
    TORCH_AVAILABLE = False

try:
    from pymatgen.core import Composition, Structure, Lattice
    PYMATGEN_AVAILABLE = True
except ImportError:
    PYMATGEN_AVAILABLE = False

# Try importing Unsloth
try:
    from unsloth import FastLanguageModel
    UNSLOTH_AVAILABLE = True
except ImportError:
    UNSLOTH_AVAILABLE = False

app = Flask(__name__, template_folder='templates', static_folder='static')

CIFS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'cifs')
os.makedirs(CIFS_DIR, exist_ok=True)

# Cache loaded models in memory (if running locally)
LOADED_MODELS = {}

# Alpaca prompt template used by CrysText
ALPACA_PROMPT = """Below is an instruction that describes a task, paired with an input that provides further context. Write a response that appropriately completes the request.
### Instruction:
{}

### Input:
{}

### Response:
{}"""

def parse_formula_fallback(formula):
    """Fallback parser for formula if pymatgen is not installed."""
    elements = re.findall(r'([A-Z][a-z]*)(\d*)', formula)
    parsed = {}
    for elem, count in elements:
        parsed[elem] = int(count) if count else 1
    return parsed

def get_system_status():
    status = {
        "torch_available": TORCH_AVAILABLE,
        "pymatgen_available": PYMATGEN_AVAILABLE,
        "unsloth_available": UNSLOTH_AVAILABLE,
        "cuda_available": False,
        "gpu_name": "None",
        "recommended_engine": "simulation"
    }
    
    if TORCH_AVAILABLE:
        status["cuda_available"] = torch.cuda.is_available()
        if torch.cuda.is_available():
            status["gpu_name"] = torch.cuda.get_device_name(0)
            if UNSLOTH_AVAILABLE:
                status["recommended_engine"] = "local"
            else:
                status["recommended_engine"] = "hf_api"
        else:
            status["recommended_engine"] = "hf_api"
    return status

def generate_simulated_cif(composition_str, space_group, ehull_value=None):
    """
    Generates a chemically reasonable, syntactically valid CIF structure.
    Acts as a simulation fallback when local GPU and HF APIs are unavailable.
    """
    # Parse elements
    if PYMATGEN_AVAILABLE:
        try:
            comp = Composition(composition_str)
            elements_dict = {str(el): val for el, val in comp.items()}
            formula = comp.reduced_formula
        except Exception:
            elements_dict = parse_formula_fallback(composition_str)
            formula = "".join([f"{k}{v}" for k, v in elements_dict.items()])
    else:
        elements_dict = parse_formula_fallback(composition_str)
        formula = "".join([f"{k}{v}" for k, v in elements_dict.items()])
    
    if not elements_dict:
        elements_dict = {"Si": 1}
        formula = "Si"
        
    elements_list = list(elements_dict.keys())
    
    # Establish a lattice parameter based on number of atoms and their size
    num_atoms = sum(elements_dict.values())
    lattice_param = 3.5 + 0.8 * (num_atoms ** (1/3))
    
    # Coordinates mapping for basic positions
    positions = [
        [0.0, 0.0, 0.0],
        [0.5, 0.5, 0.5],
        [0.0, 0.5, 0.5],
        [0.5, 0.0, 0.5],
        [0.5, 0.5, 0.0],
        [0.25, 0.25, 0.25],
        [0.75, 0.75, 0.75],
        [0.25, 0.75, 0.25],
        [0.75, 0.25, 0.75]
    ]
    
    cif_lines = [
        f"data_{formula}_simulated",
        f"_audit_creation_method 'CrysText Web App Simulation Engine'",
        f"_cell_length_a {lattice_param:.4f}",
        f"_cell_length_b {lattice_param:.4f}",
        f"_cell_length_c {lattice_param:.4f}",
        f"_cell_angle_alpha 90.0000",
        f"_cell_angle_beta 90.0000",
        f"_cell_angle_gamma 90.0000",
        f"_symmetry_space_group_name_H-M 'P 1'",
        f"_symmetry_Int_Tables_number {space_group}",
        f"loop_",
        f" _symmetry_equiv_pos_as_xyz",
        f" 'x, y, z'",
        f"loop_",
        f" _atom_site_label",
        f" _atom_site_type_symbol",
        f" _atom_site_fract_x",
        f" _atom_site_fract_y",
        f" _atom_site_fract_z",
        f" _atom_site_occupancy"
    ]
    
    idx = 0
    pos_idx = 0
    for element, count in elements_dict.items():
        for c in range(int(count)):
            pos = positions[pos_idx % len(positions)]
            # Add small offset if positions overlap
            offset_x = 0.1 * (pos_idx // len(positions))
            cif_lines.append(f" {element}{idx} {element} {pos[0] + offset_x:.4f} {pos[1]:.4f} {pos[2]:.4f} 1.0")
            idx += 1
            pos_idx += 1
            
    return "\n".join(cif_lines)

def save_to_system_downloads(filename, cif_content):
    try:
        downloads_path = Path.home() / "Downloads"
        if downloads_path.exists():
            zip_filename = filename.replace(".cif", ".zip")
            zip_path = downloads_path / zip_filename
            with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED) as zipf:
                zipf.writestr(filename, cif_content)
            print(f"[INFO] Automatically saved ZIP archive to system Downloads: {zip_path}")
    except Exception as e:
        print(f"[WARNING] Failed to save copy to system Downloads: {e}")

@app.route('/')
def home():
    return render_template('index.html')

@app.route('/api/status', methods=['GET'])
def api_status():
    return jsonify(get_system_status())

@app.route('/api/generate', methods=['POST'])
def api_generate():
    data = request.json or {}
    
    mode = data.get('mode', 'composition')  # 'composition' or 'ehull'
    composition = data.get('composition', 'NdAgHg2').strip()
    space_group = int(data.get('space_group', 225))
    ehull_value = data.get('ehull_value')
    model_path = data.get('model_path', 'truptimohanty/CrysText')
    engine = data.get('engine', 'simulation')  # 'local', 'hf_api', 'simulation'
    hf_token = data.get('hf_token', '').strip()
    
    timestamp = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
    
    # Construct input instruction
    if mode == 'composition':
        if PYMATGEN_AVAILABLE:
            try:
                comp = Composition(composition)
                reduced_comp = comp.reduced_formula
            except Exception:
                reduced_comp = composition
        else:
            reduced_comp = composition
            
        user_input = f"Material composition is {reduced_comp}. It has a space group number {space_group}."
        instruction = "Generate CIF for the given material description"
        filename = f"crystext_{reduced_comp}_{space_group}_{timestamp}.cif"
    else:
        # ehull mode
        try:
            val = float(ehull_value) if ehull_value else 0.04
        except ValueError:
            val = 0.04
        user_input = f"Energy above hull = {val:.3f} eV/atom."
        instruction = "Generate CIF for a stable material based on the given description."
        filename = f"crystext_ehull_{val:.3f}_{timestamp}.cif"

    cif_save_path = os.path.join(CIFS_DIR, filename)

    try:
        # 1. SIMULATION ENGINE
        if engine == 'simulation':
            cif_content = generate_simulated_cif(composition if mode == 'composition' else "SrTiO3", space_group, ehull_value)
            with open(cif_save_path, "w") as f:
                f.write(cif_content)
            save_to_system_downloads(filename, cif_content)
            return jsonify({
                "success": True,
                "filename": filename,
                "engine": "simulation",
                "cif": cif_content,
                "message": "Generated structure successfully in Simulation Mode."
            })
            
        # 2. HUGGING FACE INFERENCE API ENGINE
        elif engine == 'hf_api':
            import requests
            
            prompt_str = ALPACA_PROMPT.format(instruction, user_input, "")
            
            api_url = f"https://api-inference.huggingface.co/models/{model_path}"
            headers = {}
            if hf_token:
                headers["Authorization"] = f"Bearer {hf_token}"
                
            payload = {
                "inputs": prompt_str,
                "parameters": {
                    "max_new_tokens": 1500,
                    "temperature": 0.8,
                    "return_full_text": False
                }
            }
            
            # Request
            response = requests.post(api_url, headers=headers, json=payload)
            
            if response.status_code == 503:
                # Model is loading
                return jsonify({
                    "success": False,
                    "error": "The Hugging Face model is currently loading on the server. Please wait a minute and try again, or switch to Simulation Mode.",
                    "code": 503
                })
            elif response.status_code != 200:
                error_msg = f"HF API Error {response.status_code}: {response.text}"
                return jsonify({"success": False, "error": error_msg})
                
            res_data = response.json()
            if isinstance(res_data, list) and len(res_data) > 0:
                gen_text = res_data[0].get('generated_text', '')
            elif isinstance(res_data, dict) and 'generated_text' in res_data:
                gen_text = res_data['generated_text']
            else:
                gen_text = str(res_data)
                
            # Parse CIF content
            cleaned_cif = gen_text.replace("</s>", "").replace("<|end_of_text|>", "").strip()
            
            # Save
            with open(cif_save_path, "w") as f:
                f.write(cleaned_cif)
            save_to_system_downloads(filename, cleaned_cif)
            return jsonify({
                "success": True,
                "filename": filename,
                "engine": "hf_api",
                "cif": cleaned_cif,
                "message": "Generated structure successfully via Hugging Face API."
            })

        # 3. LOCAL GPU ENGINE
        elif engine == 'local':
            if not TORCH_AVAILABLE or not torch.cuda.is_available():
                return jsonify({"success": False, "error": "CUDA GPU is not available on this machine. Select Hugging Face API or Simulation mode."})
            if not UNSLOTH_AVAILABLE:
                return jsonify({"success": False, "error": "Unsloth package is not installed. Unable to run local fast inference."})
                
            # Load model if not cached
            if model_path not in LOADED_MODELS:
                model, tokenizer = FastLanguageModel.from_pretrained(
                    model_name=model_path,
                    max_seq_length=2048,
                    dtype=None,
                    load_in_4bit=True
                )
                FastLanguageModel.for_inference(model)
                LOADED_MODELS[model_path] = (model, tokenizer)
            else:
                model, tokenizer = LOADED_MODELS[model_path]
                
            # Run inference
            inputs = tokenizer(
                [
                    ALPACA_PROMPT.format(instruction, user_input, "")
                ], return_tensors="pt"
            ).to("cuda")
            
            outputs = model.generate(**inputs, max_new_tokens=2048, temperature=1.0, do_sample=True, use_cache=True)
            raw_output = tokenizer.batch_decode(outputs)
            
            response_start = raw_output[0].split("### Response:")[-1]
            cleaned_cif = response_start.replace("</s>", "").replace("<|end_of_text|>", "").strip()
            
            with open(cif_save_path, "w") as f:
                f.write(cleaned_cif)
            save_to_system_downloads(filename, cleaned_cif)
            return jsonify({
                "success": True,
                "filename": filename,
                "engine": "local",
                "cif": cleaned_cif,
                "message": f"Generated structure successfully using local GPU model: {model_path}."
            })

        else:
            return jsonify({"success": False, "error": f"Unknown engine type: {engine}"})

    except Exception as e:
        return jsonify({"success": False, "error": str(e)})

@app.route('/api/history', methods=['GET'])
def api_history():
    history = []
    if os.path.exists(CIFS_DIR):
        for fname in os.listdir(CIFS_DIR):
            if fname.endswith('.cif'):
                fpath = os.path.join(CIFS_DIR, fname)
                stat = os.stat(fpath)
                
                # Parse formula and info from file name
                mode = "composition"
                formula = "Unknown"
                space_group = "Unknown"
                ehull = None
                
                if fname.startswith("crystext_"):
                    parts = fname.split("_")
                    if "ehull" in fname:
                        mode = "ehull"
                        # crystext_ehull_0.040_20260629_131415.cif
                        try:
                            ehull = parts[2]
                        except IndexError:
                            pass
                    else:
                        # crystext_NdAgHg2_225_20260629_131415.cif
                        try:
                            formula = parts[1]
                            space_group = parts[2]
                        except IndexError:
                            pass
                
                history.append({
                    "filename": fname,
                    "size": stat.st_size,
                    "created": datetime.datetime.fromtimestamp(stat.st_mtime).strftime("%Y-%m-%d %H:%M:%S"),
                    "mode": mode,
                    "formula": formula,
                    "space_group": space_group,
                    "ehull": ehull
                })
    # Sort history newest first
    history.sort(key=lambda x: x['created'], reverse=True)
    return jsonify(history)

@app.route('/api/cif/<filename>', methods=['GET'])
def api_get_cif(filename):
    return send_from_directory(CIFS_DIR, filename)

if __name__ == '__main__':
    # Check if we are running in a production environment (like Render)
    prod_port = os.environ.get("PORT")
    if prod_port:
        port = int(prod_port)
        host = '0.0.0.0'
        debug = False
    else:
        # Local development port fallback
        import socket
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        port = 5000
        try:
            s.bind(("127.0.0.1", port))
            s.close()
        except socket.error:
            port = 5001
        host = '127.0.0.1'
        debug = True
        
    print(f"Starting server on http://{host}:{port}")
    app.run(host=host, port=port, debug=debug)
