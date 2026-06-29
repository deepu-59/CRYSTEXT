document.addEventListener("DOMContentLoaded", () => {
    // State Variables
    let activeEngine = "simulation"; // "simulation", "hf_api", "local"
    let activeMode = "composition"; // "composition", "ehull"
    let activeStyle = "sphere"; // "sphere", "stick", "line"
    let showUnitCell = true;
    let isSpinning = false;
    let cifData = "";
    let activeFilename = "";
    let glViewer = null;

    // Dom Elements
    const engineTabs = document.querySelectorAll(".engine-tab");
    const modeBtns = document.querySelectorAll(".mode-btn");
    const tabLinks = document.querySelectorAll(".tab-link");
    const tabPanes = document.querySelectorAll(".tab-pane");
    
    const compositionInputs = document.getElementById("composition-inputs");
    const ehullInputs = document.getElementById("ehull-inputs");
    const modelPathGroup = document.getElementById("model-path-group");
    const hfTokenGroup = document.getElementById("hf-token-group");
    
    const generatorForm = document.getElementById("generator-form");
    const generateBtn = document.getElementById("generate-btn");
    const consoleLog = document.getElementById("console-log");
    
    const canvasPlaceholder = document.getElementById("canvas-placeholder");
    const canvasLoader = document.getElementById("canvas-loader");
    const loaderStatusText = document.getElementById("loader-status-text");
    
    // Properties labels
    const propFormula = document.getElementById("prop-formula");
    const propSpaceGroup = document.getElementById("prop-spacegroup");
    const propLattice = document.getElementById("prop-lattice");
    const propMethod = document.getElementById("prop-method");
    
    // Buttons
    const btnSphere = document.getElementById("btn-sphere");
    const btnStick = document.getElementById("btn-stick");
    const btnLine = document.getElementById("btn-line");
    const btnCell = document.getElementById("btn-cell");
    const btnSpin = document.getElementById("btn-spin");
    const btnDownload = document.getElementById("btn-download");
    const btnClipboard = document.getElementById("btn-clipboard");
    const btnCopy = document.getElementById("btn-copy");
    
    const rawCifCode = document.getElementById("raw-cif-code");
    const historyGrid = document.getElementById("history-grid");
    const noHistoryPlaceholder = document.getElementById("no-history-placeholder");
    
    const systemStatusDot = document.getElementById("system-status-dot");
    const systemStatusText = document.getElementById("system-status-text");
    
    const notificationToast = document.getElementById("notification-toast");
    const toastIcon = document.getElementById("toast-icon");
    const toastMessage = document.getElementById("toast-message");

    // Initialize 3Dmol Viewer
    try {
        glViewer = $3Dmol.createViewer($("#mol3d"), { backgroundColor: "black" });
        log("info", "3D WebGL Crystal Viewer initialized.");
    } catch (e) {
        log("error", "Failed to initialize 3Dmol.js viewer: " + e.message);
    }

    // Load System Status
    fetchSystemStatus();
    // Load History
    fetchHistory();

    // Event Listeners for Engine Tabs
    engineTabs.forEach(tab => {
        tab.addEventListener("click", () => {
            engineTabs.forEach(t => t.classList.remove("active"));
            tab.classList.add("active");
            activeEngine = tab.dataset.engine;
            
            log("info", `Switched engine to: ${activeEngine.toUpperCase()}`);
            
            // Adjust visible fields based on engine
            if (activeEngine === "simulation") {
                modelPathGroup.style.display = "none";
                hfTokenGroup.style.display = "none";
            } else if (activeEngine === "hf_api") {
                modelPathGroup.style.display = "block";
                hfTokenGroup.style.display = "block";
            } else if (activeEngine === "local") {
                modelPathGroup.style.display = "block";
                hfTokenGroup.style.display = "none";
            }
        });
    });

    // Event Listeners for Generation Mode
    modeBtns.forEach(btn => {
        btn.addEventListener("click", () => {
            modeBtns.forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
            activeMode = btn.dataset.mode;
            
            log("info", `Switched generation mode to: ${activeMode}`);
            
            if (activeMode === "composition") {
                compositionInputs.style.display = "block";
                ehullInputs.style.display = "none";
            } else {
                compositionInputs.style.display = "none";
                ehullInputs.style.display = "block";
            }
        });
    });

    // Tab Links Navigation (3D Unit Cell vs Raw CIF)
    tabLinks.forEach(link => {
        link.addEventListener("click", () => {
            tabLinks.forEach(l => l.classList.remove("active"));
            link.classList.add("active");
            
            const targetTab = link.dataset.tab;
            tabPanes.forEach(pane => {
                if (pane.id === targetTab) {
                    pane.classList.add("active");
                } else {
                    pane.classList.remove("active");
                }
            });
            
            // Re-render viewer if switching back to viewer tab
            if (targetTab === "viewer-tab" && glViewer) {
                setTimeout(() => {
                    glViewer.resize();
                    render3DStructure();
                }, 100);
            }
        });
    });

    // Style toggles
    btnSphere.addEventListener("click", () => {
        activeStyle = "sphere";
        setActiveStyleButton(btnSphere);
        render3DStructure();
    });
    
    btnStick.addEventListener("click", () => {
        activeStyle = "stick";
        setActiveStyleButton(btnStick);
        render3DStructure();
    });
    
    btnLine.addEventListener("click", () => {
        activeStyle = "line";
        setActiveStyleButton(btnLine);
        render3DStructure();
    });

    btnCell.addEventListener("click", () => {
        showUnitCell = !showUnitCell;
        btnCell.classList.toggle("active", showUnitCell);
        log("info", `Unit Cell wireframe: ${showUnitCell ? 'ON' : 'OFF'}`);
        render3DStructure();
    });

    btnSpin.addEventListener("click", () => {
        isSpinning = !isSpinning;
        btnSpin.classList.toggle("active", isSpinning);
        log("info", `Auto-rotation: ${isSpinning ? 'ON' : 'OFF'}`);
        render3DStructure();
    });

    function setActiveStyleButton(activeBtn) {
        [btnSphere, btnStick, btnLine].forEach(btn => btn.classList.remove("active"));
        activeBtn.classList.add("active");
        log("info", `Style setting changed: ${activeStyle}`);
    }

    // Submit form for generation
    generatorForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        
        const payload = {
            mode: activeMode,
            composition: document.getElementById("composition").value,
            space_group: parseInt(document.getElementById("space_group").value) || 225,
            ehull_value: document.getElementById("ehull_value").value,
            model_path: document.getElementById("model_path").value,
            engine: activeEngine,
            hf_token: document.getElementById("hf_token").value
        };

        if (activeMode === 'composition' && !payload.composition.trim()) {
            showToast("error", "Chemical Composition is required.");
            return;
        }

        // Show loading state
        generateBtn.disabled = true;
        canvasPlaceholder.style.display = "none";
        canvasLoader.style.display = "block";
        loaderStatusText.innerText = `Loading model & running CrysText ${activeEngine}...`;
        
        log("warning", `Initiating CIF generation using ${activeEngine.toUpperCase()} engine. Please wait...`);

        try {
            const response = await fetch("/api/generate", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify(payload)
            });

            const result = await response.json();
            
            if (result.success) {
                log("success", result.message || "Crystal structure generated successfully!");
                showToast("success", "Structure generated successfully!");
                
                cifData = result.cif;
                activeFilename = result.filename;
                
                // Display in code panel
                rawCifCode.textContent = cifData;
                
                // Enable downloads/copy buttons
                btnDownload.disabled = false;
                btnClipboard.disabled = false;
                
                // Update properties sheet
                updateMetadataDisplay(payload, result.engine);
                
                // Display in 3D
                canvasLoader.style.display = "none";
                render3DStructure();
                
                // Refresh registry history list
                fetchHistory();
            } else {
                log("error", "Generation Failed: " + result.error);
                showToast("error", "Generation Failed: " + result.error);
                canvasLoader.style.display = "none";
                canvasPlaceholder.style.display = "block";
            }
        } catch (error) {
            log("error", "Network/Server error: " + error.message);
            showToast("error", "Server communication failed.");
            canvasLoader.style.display = "none";
            canvasPlaceholder.style.display = "block";
        } finally {
            generateBtn.disabled = false;
        }
    });

    // Downloads & Copies
    btnDownload.addEventListener("click", () => {
        if (!cifData || !activeFilename) return;
        downloadCIFFile(activeFilename, cifData);
    });

    btnClipboard.addEventListener("click", () => {
        copyCifToClipboard();
    });

    btnCopy.addEventListener("click", () => {
        copyCifToClipboard();
    });

    function copyCifToClipboard() {
        if (!cifData) return;
        navigator.clipboard.writeText(cifData).then(() => {
            showToast("success", "CIF code copied to clipboard!");
            log("success", "CIF text copied to clipboard successfully.");
        }).catch(err => {
            log("error", "Copy failed: " + err.message);
        });
    }

    function downloadCIFFile(filename, text) {
        if (typeof JSZip !== 'undefined') {
            const zip = new JSZip();
            zip.file(filename, text);
            zip.generateAsync({ type: "blob" }).then((content) => {
                const element = document.createElement("a");
                const url = URL.createObjectURL(content);
                const zipFilename = filename.replace(/\.cif$/, "") + ".zip";
                element.setAttribute("href", url);
                element.setAttribute("download", zipFilename);
                element.style.display = "none";
                document.body.appendChild(element);
                element.click();
                document.body.removeChild(element);
                URL.revokeObjectURL(url);
                log("info", `Downloaded ZIP containing ${filename} as: ${zipFilename}`);
            }).catch((err) => {
                log("error", "Error creating ZIP file: " + err.message);
            });
        } else {
            // Fallback if JSZip is not loaded
            const element = document.createElement("a");
            element.setAttribute("href", "data:text/plain;charset=utf-8," + encodeURIComponent(text));
            element.setAttribute("download", filename);
            element.style.display = "none";
            document.body.appendChild(element);
            element.click();
            document.body.removeChild(element);
            log("info", `Downloaded raw CIF file (ZIP fallback): ${filename}`);
        }
    }

    // Render 3D Lattice
    function render3DStructure() {
        if (!glViewer || !cifData) return;
        
        try {
            glViewer.clear();
            
            // Add unit cell model
            let model = glViewer.addModel(cifData, "cif");
            
            // Configure styles
            let style = {};
            if (activeStyle === 'sphere') {
                style = { sphere: { scale: 0.26, colorscheme: "Jmol" } };
            } else if (activeStyle === 'stick') {
                style = { stick: { radius: 0.14, colorscheme: "Jmol" } };
            } else {
                style = { line: { colorscheme: "Jmol" } };
            }
            
            glViewer.setStyle({}, style);
            
            // Add wireframe bounding box representation
            if (showUnitCell) {
                glViewer.addUnitCell(model, {
                    box: { color: 'white', radius: 0.04, opacity: 0.6 }
                });
            }
            
            glViewer.zoomTo();
            glViewer.render();
            
            // Animate spin
            if (isSpinning) {
                glViewer.animate({ loop: "backward", step: 0.003 });
            } else {
                glViewer.stopAnimate();
            }
        } catch (e) {
            log("error", "Render Error: " + e.message);
        }
    }

    // Helper to extract crystallographic metadata from generated string
    function updateMetadataDisplay(payload, engine) {
        if (!cifData) return;
        
        let a = (cifData.match(/_cell_length_a\s+([0-9.]+)/) || [])[1] || "-";
        let b = (cifData.match(/_cell_length_b\s+([0-9.]+)/) || [])[1] || "-";
        let c = (cifData.match(/_cell_length_c\s+([0-9.]+)/) || [])[1] || "-";
        
        let spg = (cifData.match(/_symmetry_Int_Tables_number\s+(\d+)/) || [])[1] || 
                  (cifData.match(/_symmetry_space_group_name_H-M\s+['"]?([^'"\n]+)['"]?/) || [])[1] || "-";
                  
        propFormula.innerText = payload.mode === 'composition' ? payload.composition : "E-hull Cond.";
        propSpaceGroup.innerText = payload.mode === 'composition' ? payload.space_group : spg;
        
        if (a !== "-" && b !== "-" && c !== "-") {
            propLattice.innerText = `${parseFloat(a).toFixed(2)}, ${parseFloat(b).toFixed(2)}, ${parseFloat(c).toFixed(2)}`;
        } else {
            propLattice.innerText = "-";
        }
        
        propMethod.innerText = engine;
    }

    // Fetch System Hardware Status
    async function fetchSystemStatus() {
        try {
            const response = await fetch("/api/status");
            const status = await response.json();
            
            // Render Status indicator
            systemStatusDot.classList.add("active");
            
            let label = "Simulation Mode Available";
            if (status.cuda_available) {
                label = `GPU Active: ${status.gpu_name}`;
                systemStatusPillColor("var(--color-success)");
            } else if (status.torch_available) {
                label = "CPU Mode (No GPU)";
                systemStatusPillColor("var(--color-warning)");
            } else {
                systemStatusPillColor("var(--text-dim)");
            }
            systemStatusText.innerText = label;
            
            // Switch current active engine tab based on recommendations
            activeEngine = status.recommended_engine;
            engineTabs.forEach(tab => {
                tab.classList.toggle("active", tab.dataset.engine === activeEngine);
            });
            // Update fields display matching tab selection
            if (activeEngine === "simulation") {
                modelPathGroup.style.display = "none";
                hfTokenGroup.style.display = "none";
            }
            
            log("info", `Hardware check: CUDA=${status.cuda_available}, Unsloth=${status.unsloth_available}. Recommend: ${activeEngine}`);
        } catch (e) {
            systemStatusDot.classList.remove("active");
            systemStatusText.innerText = "Backend Offline";
            systemStatusPillColor("var(--color-danger)");
            log("error", "Failed to connect to Flask backend API server.");
        }
    }

    function systemStatusPillColor(color) {
        document.getElementById("system-status-pill").style.borderColor = color;
    }

    // Load History list from backend
    async function fetchHistory() {
        try {
            const response = await fetch("/api/history");
            const history = await response.json();
            
            if (history && history.length > 0) {
                noHistoryPlaceholder.style.display = "none";
                historyGrid.innerHTML = ""; // Clear
                
                history.forEach(item => {
                    const card = document.createElement("div");
                    card.className = "history-card";
                    
                    const isEhull = item.mode === "ehull";
                    const titleText = isEhull ? `E-hull: ${item.ehull} eV` : item.formula;
                    const subtitleText = isEhull ? `Symmetry Generated` : `Space Group: ${item.space_group}`;
                    
                    card.innerHTML = `
                        <div class="history-header">
                            <span class="history-formula">${titleText}</span>
                            <span class="history-badge ${isEhull ? 'badge-ehull' : 'badge-comp'}">${item.mode}</span>
                        </div>
                        <div class="history-details">${subtitleText}</div>
                        <div class="history-footer">
                            <span><i class="fa-solid fa-file-code"></i> ${(item.size / 1024).toFixed(1)} KB</span>
                            <span>${item.created}</span>
                        </div>
                    `;
                    
                    // Click history card to load
                    card.addEventListener("click", () => {
                        loadHistoryCIF(item.filename);
                    });
                    
                    historyGrid.appendChild(card);
                });
            } else {
                noHistoryPlaceholder.style.display = "block";
                historyGrid.innerHTML = "";
                historyGrid.appendChild(noHistoryPlaceholder);
            }
        } catch (e) {
            log("error", "Error loading history catalog: " + e.message);
        }
    }

    // Fetch and load a CIF from local saved folder
    async function loadHistoryCIF(filename) {
        log("info", `Loading structure model from catalog: ${filename}`);
        try {
            const response = await fetch(`/api/cif/${filename}`);
            cifData = await response.text();
            activeFilename = filename;
            
            // Set code tab text
            rawCifCode.textContent = cifData;
            btnDownload.disabled = false;
            btnClipboard.disabled = false;
            
            // Deduce properties
            let a = (cifData.match(/_cell_length_a\s+([0-9.]+)/) || [])[1] || "-";
            let b = (cifData.match(/_cell_length_b\s+([0-9.]+)/) || [])[1] || "-";
            let c = (cifData.match(/_cell_length_c\s+([0-9.]+)/) || [])[1] || "-";
            let spg = (cifData.match(/_symmetry_Int_Tables_number\s+(\d+)/) || [])[1] || 
                      (cifData.match(/_symmetry_space_group_name_H-M\s+['"]?([^'"\n]+)['"]?/) || [])[1] || "-";
            
            // Check if ehull in name
            const isEhull = filename.includes("ehull");
            
            propFormula.innerText = isEhull ? "E-hull Cond." : (filename.split("_")[1] || "Unknown");
            propSpaceGroup.innerText = isEhull ? spg : (filename.split("_")[2] || spg);
            if (a !== "-" && b !== "-" && c !== "-") {
                propLattice.innerText = `${parseFloat(a).toFixed(2)}, ${parseFloat(b).toFixed(2)}, ${parseFloat(c).toFixed(2)}`;
            } else {
                propLattice.innerText = "-";
            }
            propMethod.innerText = filename.includes("simulated") ? "simulation" : "inference";
            
            // Switch tabs visually to viewer
            tabLinks.forEach(l => l.classList.toggle("active", l.dataset.tab === "viewer-tab"));
            tabPanes.forEach(pane => pane.classList.toggle("active", pane.id === "viewer-tab"));
            
            canvasPlaceholder.style.display = "none";
            canvasLoader.style.display = "none";
            
            setTimeout(() => {
                glViewer.resize();
                render3DStructure();
            }, 100);
            
            showToast("success", "Loaded crystal from history.");
        } catch (error) {
            log("error", "Failed to retrieve history structure: " + error.message);
        }
    }

    // Logger Utility
    function log(type, msg) {
        const time = new Date().toLocaleTimeString();
        const line = document.createElement("div");
        line.className = `console-line ${type}`;
        line.innerHTML = `<span style="color: var(--text-dim);">[${time}]</span> ${msg}`;
        
        consoleLog.appendChild(line);
        consoleLog.scrollTop = consoleLog.scrollHeight;
    }

    // Toast Utility
    function showToast(type, message) {
        toastMessage.innerText = message;
        
        // Icon swap
        if (type === "success") {
            toastIcon.className = "fa-solid fa-circle-check";
            notificationToast.className = "toast toast-success show";
        } else {
            toastIcon.className = "fa-solid fa-triangle-exclamation";
            notificationToast.className = "toast toast-error show";
        }
        
        setTimeout(() => {
            notificationToast.classList.remove("show");
        }, 3500);
    }
});
