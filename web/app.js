// ==========================================================================
// Shell Parity Analyzer - Frontend Application Logic
// ==========================================================================

const VF = Vex.Flow;
const PITCH_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

// アプリケーションのグローバル状態
let appState = {
    ticksPerBeat: 480,
    melody: [],
    chords: [],
    totalBars: 4,
    tempo: 120,
    isPlaying: false,
    playbackTimer: null,
    audioCtx: null,
    synthNodes: [],
    playbackPosition: 0, // 現在の再生 tick
    maxTicks: 0,
    staveNotePositions: [], // 各メロディノートの描画X座標を保持
    chordPositions: []      // 各コードの描画X座標を保持
};

// グラフオブジェクト
let parityChart = null;

// ドキュメントロード完了時の初期化
document.addEventListener('DOMContentLoaded', () => {
    initApp();
});

function initApp() {
    // UI要素のイベントリスナー設定
    setupUpload();
    setupPlaybackControls();
    
    // HTML内に埋め込まれた初期データを取得
    const dataEl = document.getElementById('analysis-data');
    if (dataEl && dataEl.textContent.trim() !== 'null') {
        try {
            const initialData = JSON.parse(dataEl.textContent);
            loadAnalysisData(initialData);
        } catch (e) {
            console.error("埋め込みデータの解析エラー:", e);
        }
    } else {
        // 初期データがない場合はサーバーから test.mid の解析データを取得してみる
        fetchDefaultData();
    }
}

// サーバーからデフォルトのデータを取得
async function fetchDefaultData() {
    try {
        const response = await fetch('/api/analyze-default');
        if (response.ok) {
            const data = await response.json();
            loadAnalysisData(data);
        }
    } catch (e) {
        console.log("ローカルAPIに接続できません（スタンドアロンモード）。ファイルをドラッグ＆ドロップしてください。");
        document.getElementById('status-badge').textContent = "No File Loaded";
    }
}

// 分析データをロードして画面を更新
function loadAnalysisData(data) {
    if (!data || !data.melody) return;
    
    appState.ticksPerBeat = data.ticks_per_beat || 480;
    appState.melody = data.melody;
    appState.chords = data.chords;
    appState.tempo = data.tempo || 120;
    
    // 小節数の計算
    const maxMelodyBar = appState.melody.length > 0 ? Math.max(...appState.melody.map(m => m.bar)) : 1;
    const maxChordBar = appState.chords.length > 0 ? Math.max(...appState.chords.map(c => c.bar)) : 1;
    appState.totalBars = Math.max(maxMelodyBar, maxChordBar, 4); // 最低4小節
    
    // 最大 ticks 数
    const maxMelodyTick = appState.melody.length > 0 ? Math.max(...appState.melody.map(m => m.tick + m.duration)) : 0;
    const maxChordTick = appState.chords.length > 0 ? Math.max(...appState.chords.map(c => c.tick + c.duration)) : 0;
    appState.maxTicks = Math.max(maxMelodyTick, maxChordTick);
    
    // UI表示の更新
    document.getElementById('status-badge').textContent = "Ready";
    document.getElementById('status-badge').className = "status-badge";
    document.getElementById('btn-play').disabled = false;
    document.getElementById('btn-stop').disabled = false;
    
    // テンポ入力UIの同期
    const tempoSlider = document.getElementById('tempo-input');
    const tempoNumber = document.getElementById('tempo-number-input');
    if (tempoSlider) tempoSlider.value = appState.tempo;
    if (tempoNumber) tempoNumber.value = appState.tempo;
    
    // 再描画
    renderAll();
}

// 楽譜とグラフをすべて描画
function renderAll() {
    renderScore();
    renderChart();
    // オーバーレイを追加
    setTimeout(renderOverlays, 100);
}

// 12音のMIDIノートからVexFlowキー名を取得するヘルパー
function midiNoteToVexKey(midiNote) {
    const pitchNames = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
    const pitchIndex = midiNote % 12;
    const octave = Math.floor(midiNote / 12) - 1;
    let name = pitchNames[pitchIndex];
    // VexFlowではシャープはそのまま # を付ける
    return `${name}/${octave}`;
}

// 楽譜（大譜表）のレンダリング
function renderScore() {
    const container = document.getElementById('score-container');
    container.innerHTML = ''; // クリア
    appState.staveNotePositions = [];
    appState.chordPositions = [];
    
    // コンテナのサイズ設定
    const staveWidth = 240;
    const totalWidth = staveWidth * appState.totalBars + 100;
    
    // VexFlow レンダラーのセットアップ
    const renderer = new VF.Renderer(container, VF.Renderer.Backends.SVG);
    renderer.resize(totalWidth, 310); // コードバッジ表示のため高さを310に拡張する
    const context = renderer.getContext();
    context.setFont("Arial", 10, "").setBackgroundFillStyle("#eed");
    
    // 各小節の音符・和音を分類
    const melodyByBar = {};
    const chordsByBar = {};
    for (let bar = 1; bar <= appState.totalBars; bar++) {
        melodyByBar[bar] = appState.melody.filter(m => m.bar === bar);
        chordsByBar[bar] = appState.chords.filter(c => c.bar === bar);
    }
    
    // 小節ごとに描画
    let stavesTreble = [];
    let stavesBass = [];
    
    for (let bar = 1; bar <= appState.totalBars; bar++) {
        const isFirst = (bar === 1);
        const x = isFirst ? 10 : 80 + (bar - 1) * staveWidth;
        const width = isFirst ? staveWidth + 70 : staveWidth;
        
        // 譜表（Stave）の生成
        const staveTreble = new VF.Stave(x, 15, width);
        const staveBass = new VF.Stave(x, 135, width);
        
        if (isFirst) {
            staveTreble.addClef("treble").addTimeSignature("4/4");
            staveBass.addClef("bass").addTimeSignature("4/4");
        }
        
        staveTreble.setContext(context).draw();
        staveBass.setContext(context).draw();
        
        stavesTreble.push(staveTreble);
        stavesBass.push(staveBass);
        
        // 大括弧（Brace）と開始小節線
        if (isFirst) {
            new VF.StaveConnector(staveTreble, staveBass)
                .setType(VF.StaveConnector.type.BRACE)
                .setContext(context)
                .draw();
            new VF.StaveConnector(staveTreble, staveBass)
                .setType(VF.StaveConnector.type.SINGLE)
                .setContext(context)
                .draw();
        }
        
        // 小節の終わりの線
        const connectorType = (bar === appState.totalBars) ? VF.StaveConnector.type.DOUBLE : VF.StaveConnector.type.SINGLE;
        new VF.StaveConnector(staveTreble, staveBass)
            .setType(connectorType)
            .setContext(context)
            .draw();
            
        // --- メロディ（Treble）ノートの構築 ---
        const barMelody = melodyByBar[bar];
        let trebleNotes = [];
        
        // 8分音符スロット（1小節=8スロット）で量子化する
        // beat値（midi_parserが付与）から直接スロットを計算する。
        // tickの絶対値やstart_tickには依存しないため、あらゆるMIDIファイルで安定動作する。
        // beat 1.0 → slot 0, beat 1.5 → slot 1, beat 2.0 → slot 2, ... beat 4.5 → slot 7
        const slots = Array(8).fill(null);
        
        barMelody.forEach(m => {
            const slotIdx = Math.round((m.beat - 1.0) / 0.5);
            if (slotIdx >= 0 && slotIdx < 8) {
                slots[slotIdx] = { note: m.note, id: `melody-note-${m.tick}`, originalIndex: appState.melody.indexOf(m) };
            }
        });
        
        // スロットから VexFlow 音符を生成する
        for (let i = 0; i < 8; i++) {
            if (slots[i]) {
                const key = midiNoteToVexKey(slots[i].note);
                const isAccidental = key.includes('#') || key.includes('b');
                
                const staveNote = new VF.StaveNote({
                    clef: "treble",
                    keys: [key],
                    duration: "8" // 8分音符固定で量子化する
                });
                
                if (isAccidental) {
                    const accSymbol = key.includes('#') ? '#' : 'b';
                    staveNote.addModifier(new VF.Accidental(accSymbol), 0);
                }
                
                // 再生同期用にX座標情報を保持するためのマーク
                staveNote.melodyIndex = slots[i].originalIndex;
                staveNote.noteId = slots[i].id;
                
                trebleNotes.push(staveNote);
            } else {
                // 空きスロットは8分休符にする
                trebleNotes.push(new VF.StaveNote({
                    clef: "treble",
                    keys: ["b/4"],
                    duration: "8r"
                }));
            }
        }
        
        // --- コード（Bass）ノートの構築 ---
        // 楽譜描画用として、先頭コードのみを全音符でBassに配置する
        const barChords = chordsByBar[bar];
        let bassNotes = [];
        
        if (barChords.length > 0) {
            // 先頭コードを全音符として描画する（楽譜の構造はここで定義）
            const c = barChords[0];
            const keys = c.notes.map(n => midiNoteToVexKey(n));
            
            const chordNote = new VF.StaveNote({
                clef: "bass",
                keys: keys,
                duration: "1" // 全音符として固定する
            });
            
            // フラットやシャープがある場合のアクシデンタルを追加する
            keys.forEach((k, idx) => {
                if (k.includes('#') || k.includes('b')) {
                    const symbol = k.includes('#') ? '#' : 'b';
                    chordNote.addModifier(new VF.Accidental(symbol), idx);
                }
            });
            
            chordNote.chordData = c;
            chordNote.noteId = `chord-note-${c.tick}`;
            bassNotes.push(chordNote);
        } else {
            // コードがない小節は全休符にする
            bassNotes.push(new VF.StaveNote({
                clef: "bass",
                keys: ["d/3"],
                duration: "1r"
            }));
        }
        
        // フォーマットと描画
        try {
            const voiceTreble = new VF.Voice({ num_beats: 4, beat_value: 4 }).addTickables(trebleNotes);
            const voiceBass = new VF.Voice({ num_beats: 4, beat_value: 4 }).addTickables(bassNotes);
            
            const formatter = new VF.Formatter().joinVoices([voiceTreble, voiceBass]);
            formatter.format([voiceTreble, voiceBass], width - (isFirst ? 80 : 20));
            
            voiceTreble.draw(context, staveTreble);
            voiceBass.draw(context, staveBass);
            
            // 各メロディノートの絶対描画座標（X）を保存する
            trebleNotes.forEach(staveNote => {
                if (staveNote.melodyIndex !== undefined) {
                    const originalIndex = staveNote.melodyIndex;
                    const x = staveNote.getAbsoluteX();
                    appState.staveNotePositions.push({ index: originalIndex, x: x, tick: appState.melody[originalIndex].tick });
                }
            });
            
            // コードバッジのX座標をbeat位置の比率から推算して全件chordPositionsに登録する
            // 1小節内に複数のコードがある場合でも全て表示できるようにする
            if (barChords.length > 0) {
                // staveのnoteStartX（クレフ・拍子記号の後）と右端からX範囲を計算する
                const noteStartX = staveBass.getNoteStartX();
                const noteEndX = staveBass.getX() + staveBass.getWidth() - 10;
                const noteAreaWidth = noteEndX - noteStartX;
                
                barChords.forEach(c => {
                    // beat値（1.0〜4.5+）から小節内の割合を計算してX座標を推算する
                    const beatRatio = Math.min((c.beat - 1.0) / 4.0, 0.95);
                    const estX = noteStartX + beatRatio * noteAreaWidth;
                    appState.chordPositions.push({
                        tick: c.tick,
                        x: estX,
                        name: c.detected_name || 'N.C.'
                    });
                });
            }
        } catch (e) {
            console.error("VexFlow 描画エラー (Bar " + bar + "):", e);
        }
    }
}

// 楽譜の音符の上にパリティマークと度数、コードバッジを重ねて描画する
function renderOverlays() {
    const overlayContainer = document.getElementById('degree-overlay-container');
    overlayContainer.innerHTML = ''; // クリア
    
    // score-outer-wrapper の padding 分のオフセット量を取得する
    // VexFlow の getAbsoluteX() はSVG内座標を返すが、
    // オーバーレイはpadding付きラッパー内に配置されるためずれが生じる
    const scoreWrapper = document.querySelector('.score-outer-wrapper');
    const wrapperStyle = scoreWrapper ? window.getComputedStyle(scoreWrapper) : null;
    const paddingLeft = wrapperStyle ? parseFloat(wrapperStyle.paddingLeft) : 24;

    // 1. 各メロディ音に対するパリティマークと度数の描画
    // staveNotePositions の絶対X座標（SVG内）にpadding分を加算して配置する
    appState.staveNotePositions.forEach(pos => {
        const m = appState.melody[pos.index];
        const x = pos.x + paddingLeft; // SVG内X座標にpaddingLeftを加算してずれを補正する
        const y = 15; // ト音記号の五線譜の上の固定Y位置
        
        const overlay = document.createElement('div');
        overlay.className = 'note-overlay';
        overlay.style.left = `${x}px`;
        overlay.style.top = `${y}px`;
        
        // パリティマーク
        const parityIcon = document.createElement('div');
        parityIcon.className = m.parity === 'e' ? 'parity-icon-e' : 'parity-icon-o';
        if (m.parity === 'o') parityIcon.textContent = 'o';
        overlay.appendChild(parityIcon);
        
        // 度数テキスト
        const degreeLbl = document.createElement('div');
        degreeLbl.className = 'degree-text-lbl';
        degreeLbl.textContent = m.degree_text;
        overlay.appendChild(degreeLbl);
        
        overlayContainer.appendChild(overlay);
    });
    
    // 2. 各コードに対するコード名バッジの描画
    // chordPositions の絶対X座標（SVG内）にpadding分を加算して配置する
    // ヘ音記号の五線譜はY=135 から始まり高さ約80px。バッジは音符の下（Y=260）に配置する
    appState.chordPositions.forEach(pos => {
        const x = pos.x + paddingLeft; // paddingLeft分を加算してずれを補正する
        const y = 265; // ヘ音記号の五線譜の下（音符と被らないように十分な余白を設ける）
        
        const badge = document.createElement('div');
        badge.className = 'code-badge-overlay';
        badge.style.left = `${x}px`;
        badge.style.top = `${y}px`;
        badge.textContent = pos.name || 'N.C.';
        
        overlayContainer.appendChild(badge);
    });
    
    // 再生バーの再追加
    const playbar = document.createElement('div');
    playbar.id = 'playback-bar';
    playbar.className = 'playback-bar';
    overlayContainer.appendChild(playbar);
}

// シェル傾性（緊張度）グラフのレンダリング (Chart.js)
function renderChart() {
    const ctx = document.getElementById('parity-chart').getContext('2d');
    
    if (parityChart) {
        parityChart.destroy(); // 既存グラフを破棄する
    }
    
    if (appState.melody.length === 0) return;
    
    // データセットの生成
    const labels = appState.melody.map(m => {
        return `Bar ${m.bar} Beat ${m.beat}`;
    });
    
    const dataPoints = appState.melody.map(m => m.tension);
    const pointColors = appState.melody.map(m => {
        // e = オレンジ, o = 緑
        return m.parity === 'e' ? '#ea580c' : '#059669';
    });
    
    parityChart = new Chart(ctx, {
        type: 'line',
        data: {
            labels: labels,
            datasets: [{
                label: 'シェル傾性 (緊張度)',
                data: dataPoints,
                borderColor: 'rgba(124, 58, 237, 0.4)', /* 白背景で見やすい紫色に変更する */
                borderWidth: 2,
                pointBackgroundColor: pointColors,
                pointBorderColor: pointColors,
                pointRadius: 6,
                pointHoverRadius: 8,
                tension: 0.15,
                fill: false
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    display: false // 凡例非表示
                },
                tooltip: {
                    callbacks: {
                        label: function(context) {
                            const melodyNote = appState.melody[context.dataIndex];
                            const noteNames = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
                            const name = noteNames[melodyNote.note % 12] + Math.floor(melodyNote.note / 12 - 1);
                            return `音: ${name} | 度数: ${melodyNote.degree_text} | 緊張度: ${melodyNote.tension}`;
                        }
                    }
                }
            },
            scales: {
                y: {
                    min: -0.3,
                    max: 3.6, /* 小節ラベル用の余白を確保するため、最大値を3.3から3.6へ広げる */
                    ticks: {
                        stepSize: 1,
                        callback: function(value) {
                            if (value < 0 || value > 3 || value % 1 !== 0) return '';
                            const labels = ['0: 安定 (odd)', '1: 弱緊張 (2/6)', '2: 中緊張 (4/b6)', '3: 強緊張 (b2)'];
                            return labels[value];
                        },
                        color: '#475569' /* 白背景用に暗いグレーへ変更する */
                    },
                    grid: {
                        color: 'rgba(0, 0, 0, 0.06)' /* グリッド線を薄い黒透過へ変更する */
                    }
                },
                x: {
                    ticks: {
                        color: '#475569', /* 白背景用に暗いグレーへ変更する */
                        maxRotation: 45,
                        minRotation: 45
                    },
                    grid: {
                        color: 'rgba(0, 0, 0, 0.03)' /* グリッド線を薄い黒透過へ変更する */
                    }
                }
            }
        },
        plugins: [{
            id: 'barLines',
            afterDraw: (chart) => {
                const ctx = chart.ctx;
                const xAxis = chart.scales.x;
                const yAxis = chart.scales.y;
                
                ctx.save();
                ctx.strokeStyle = 'rgba(15, 23, 42, 0.15)'; // 白背景に適した薄いグレー
                ctx.lineWidth = 1.5;
                ctx.setLineDash([4, 4]); // 破線にする
                
                // 最初の小節（Bar 1）のラベルを最初のデータ点の真上に描画する
                if (appState.melody.length > 0) {
                    const xFirst = xAxis.getPixelForTick(0);
                    ctx.fillStyle = '#475569';
                    ctx.font = 'bold 10px sans-serif';
                    ctx.textAlign = 'left'; // グラフ枠外へのはみ出しを防ぐため左揃えにする
                    ctx.textBaseline = 'bottom';
                    ctx.fillText('Bar 1', xFirst, yAxis.top - 4);
                }
                
                for (let i = 1; i < appState.melody.length; i++) {
                    const prev = appState.melody[i - 1];
                    const curr = appState.melody[i];
                    
                    // 小節が切り替わったタイミングを検出する
                    if (curr.bar !== prev.bar) {
                        const xPrev = xAxis.getPixelForTick(i - 1);
                        const xCurr = xAxis.getPixelForTick(i);
                        
                        const prevBeat = prev.beat;
                        const currBeat = curr.beat;
                        
                        // 4/4拍子において小節の終端は5.0相当
                        const distToEnd = 5.0 - prevBeat;
                        const distFromStart = currBeat - 1.0;
                        
                        let ratio = 0.5;
                        if (distToEnd + distFromStart > 0) {
                            ratio = distToEnd / (distToEnd + distFromStart);
                        }
                        
                        // 前後のデータポイント位置から小節境界のX座標を線形補間する
                        const xMid = xPrev + (xCurr - xPrev) * ratio;
                        
                        // 縦の小節線を描画する
                        ctx.beginPath();
                        ctx.moveTo(xMid, yAxis.top);
                        ctx.lineTo(xMid, yAxis.bottom);
                        ctx.stroke();
                        
                        // 小節番号テキストを描画する
                        ctx.fillStyle = '#475569';
                        ctx.font = 'bold 10px sans-serif';
                        ctx.textAlign = 'center';
                        ctx.textBaseline = 'bottom';
                        ctx.fillText(`Bar ${curr.bar}`, xMid, yAxis.top - 4);
                    }
                }
                ctx.restore();
            }
        }]
    });
}

// ==========================================================================
// Web Audio API 音声再生機能
// ==========================================================================

function setupPlaybackControls() {
    const btnPlay = document.getElementById('btn-play');
    const btnPause = document.getElementById('btn-pause');
    const btnStop = document.getElementById('btn-stop');
    const tempoSlider = document.getElementById('tempo-input');
    const tempoNumber = document.getElementById('tempo-number-input');
    
    btnPlay.addEventListener('click', () => {
        startPlayback();
    });
    
    btnPause.addEventListener('click', () => {
        pausePlayback();
    });
    
    btnStop.addEventListener('click', () => {
        stopPlayback();
    });
    
    function updateTempo(newTempo) {
        newTempo = Math.max(60, Math.min(240, newTempo));
        appState.tempo = newTempo;
        tempoSlider.value = newTempo;
        tempoNumber.value = newTempo;
    }
    
    tempoSlider.addEventListener('input', (e) => {
        updateTempo(parseInt(e.target.value));
    });
    
    tempoNumber.addEventListener('change', (e) => {
        let val = parseInt(e.target.value);
        if (isNaN(val)) val = 120;
        updateTempo(val);
    });
    
    tempoNumber.addEventListener('input', (e) => {
        let val = parseInt(e.target.value);
        if (!isNaN(val)) {
            if (val >= 60 && val <= 240) {
                appState.tempo = val;
                tempoSlider.value = val;
            }
        }
    });
}

function initAudio() {
    if (!appState.audioCtx) {
        appState.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (appState.audioCtx.state === 'suspended') {
        appState.audioCtx.resume();
    }
}

// 再生開始
function startPlayback() {
    initAudio();
    if (appState.isPlaying) return;
    
    appState.isPlaying = true;
    document.getElementById('btn-play').style.display = 'none';
    document.getElementById('btn-pause').style.display = 'flex';
    document.getElementById('btn-pause').disabled = false;
    
    // 再生バーを表示
    const playbar = document.getElementById('playback-bar');
    if (playbar) playbar.style.display = 'block';
    
    const startTime = appState.audioCtx.currentTime;
    const startTick = appState.playbackPosition;
    
    // スケジューラータイマーの起動（50ms間隔で走査）
    appState.playbackTimer = setInterval(() => {
        const elapsedSec = appState.audioCtx.currentTime - startTime;
        // tick換算
        // 1秒あたりのbeats = BPM / 60
        // 1秒あたりのticks = (BPM / 60) * ticksPerBeat
        const ticksPerSec = (appState.tempo / 60) * appState.ticksPerBeat;
        const currentTick = startTick + Math.round(elapsedSec * ticksPerSec);
        
        appState.playbackPosition = currentTick;
        
        // 再生が終了したかチェック
        if (currentTick >= appState.maxTicks + 480) {
            stopPlayback();
            return;
        }
        
        // このフレームで再生すべき音をスケジューリング
        scheduleNotes(currentTick, ticksPerSec);
        updatePlaybackIndicator(currentTick);
    }, 50);
}

// 一時停止
function pausePlayback() {
    appState.isPlaying = false;
    clearInterval(appState.playbackTimer);
    document.getElementById('btn-play').style.display = 'flex';
    document.getElementById('btn-pause').style.display = 'none';
    
    // 全ての発音を停止
    stopAllSynthNodes();
}

// 停止
function stopPlayback() {
    appState.isPlaying = false;
    clearInterval(appState.playbackTimer);
    appState.playbackPosition = 0;
    
    document.getElementById('btn-play').style.display = 'flex';
    document.getElementById('btn-pause').style.display = 'none';
    
    const playbar = document.getElementById('playback-bar');
    if (playbar) playbar.style.display = 'none';
    
    // 全ての発音を停止
    stopAllSynthNodes();
    
    // グラフの選択状態もリセット
    if (parityChart) {
        parityChart.setActiveElements([]);
        parityChart.update();
    }
}

// 現在の tick に応じた再生音のトリガー
let lastScheduledMelodyIndex = -1;
let lastScheduledChordIndex = -1;

function scheduleNotes(currentTick, ticksPerSec) {
    const lookaheadTicks = ticksPerSec * 0.1; // 100ms先まで先読み
    
    // メロディのスケジュール
    appState.melody.forEach((m, idx) => {
        if (m.tick >= currentTick && m.tick < currentTick + lookaheadTicks) {
            if (idx !== lastScheduledMelodyIndex) {
                lastScheduledMelodyIndex = idx;
                const noteTime = appState.audioCtx.currentTime + (m.tick - currentTick) / ticksPerSec;
                const noteDurSec = (m.duration / appState.ticksPerBeat) * (60 / appState.tempo);
                
                playSynthTone(m.note, noteTime, noteDurSec, 0.2, 'triangle'); // リード音は三角波で柔らかく
            }
        }
    });
    
    // コードのスケジュール
    appState.chords.forEach((c, idx) => {
        if (c.tick >= currentTick && c.tick < currentTick + lookaheadTicks) {
            if (idx !== lastScheduledChordIndex) {
                lastScheduledChordIndex = idx;
                const noteTime = appState.audioCtx.currentTime + (c.tick - currentTick) / ticksPerSec;
                const noteDurSec = (c.duration / appState.ticksPerBeat) * (60 / appState.tempo);
                
                // 構成音すべてを発音（ポリシンセ）
                c.notes.forEach((note, nIdx) => {
                    // ベース音は少し音量アップ＆のこぎり波で力強く、その他はサイン波
                    const isBass = nIdx === 0;
                    const type = isBass ? 'sawtooth' : 'sine';
                    const vol = isBass ? 0.08 : 0.04;
                    playSynthTone(note, noteTime, noteDurSec, vol, type);
                });
            }
        }
    });
}

// 簡易オシレーターシンセによる単音発音
function playSynthTone(midiNote, startTime, durationSec, volumeValue, type = 'sine') {
    const freq = 440 * Math.pow(2, (midiNote - 69) / 12);
    
    const osc = appState.audioCtx.createOscillator();
    const gainNode = appState.audioCtx.createGain();
    
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);
    
    // ローパスフィルターで高域を優しく
    let filterNode = null;
    if (type === 'sawtooth') {
        filterNode = appState.audioCtx.createBiquadFilter();
        filterNode.type = 'lowpass';
        filterNode.frequency.setValueAtTime(400, startTime); // ベース用に低域のみ
        osc.connect(filterNode);
        filterNode.connect(gainNode);
    } else {
        osc.connect(gainNode);
    }
    
    gainNode.connect(appState.audioCtx.destination);
    
    // ボリュームのエンベロープ (アタック、ディケイ、サステイン、リリース)
    gainNode.gain.setValueAtTime(0, startTime);
    gainNode.gain.linearRampToValueAtTime(volumeValue, startTime + 0.02); // アタック 20ms
    gainNode.gain.setValueAtTime(volumeValue, startTime + durationSec - 0.05);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec); // リリース 50ms
    
    osc.start(startTime);
    osc.stop(startTime + durationSec);
    
    const nodeRef = { osc, gainNode, filterNode };
    appState.synthNodes.push(nodeRef);
    
    // 演奏終了後に参照をクリーンアップ
    setTimeout(() => {
        const i = appState.synthNodes.indexOf(nodeRef);
        if (i !== -1) appState.synthNodes.splice(i, 1);
    }, (startTime - appState.audioCtx.currentTime + durationSec + 0.5) * 1000);
}

function stopAllSynthNodes() {
    appState.synthNodes.forEach(node => {
        try {
            node.osc.stop();
        } catch(e) {}
    });
    appState.synthNodes = [];
    lastScheduledMelodyIndex = -1;
    lastScheduledChordIndex = -1;
}

// 再生インジケーター（シークバー）とグラフのハイライトの更新
function updatePlaybackIndicator(currentTick) {
    const playbar = document.getElementById('playback-bar');
    if (!playbar) return;
    
    // 現在のtickに最も近い、または超えた直後の楽譜ノートの描画X座標を探す
    let bestX = 0;
    let closestMelodyIdx = -1;
    let minDiff = Infinity;
    
    appState.staveNotePositions.forEach(pos => {
        const diff = Math.abs(pos.tick - currentTick);
        if (diff < minDiff) {
            minDiff = diff;
            bestX = pos.x;
            closestMelodyIdx = pos.index;
        }
    });
    
    // 楽譜シークバーを移動
    if (bestX > 0) {
        playbar.style.left = `${bestX}px`;
    }
    
    // グラフの対応点をハイライト表示
    if (parityChart && closestMelodyIdx !== -1) {
        parityChart.setActiveElements([{
            datasetIndex: 0,
            index: closestMelodyIdx
        }]);
        parityChart.update();
    }
}

// ==========================================================================
// ドラッグ＆ドロップおよびファイルアップロード処理
// ==========================================================================

function setupUpload() {
    const dropZone = document.getElementById('drop-zone');
    const fileInput = document.getElementById('file-input');
    
    // ドラッグ＆ドロップイベント
    ['dragenter', 'dragover'].forEach(eventName => {
        dropZone.addEventListener(eventName, (e) => {
            e.preventDefault();
            dropZone.classList.add('dragover');
        }, false);
    });
    
    ['dragleave', 'drop'].forEach(eventName => {
        dropZone.addEventListener(eventName, (e) => {
            e.preventDefault();
            dropZone.classList.remove('dragover');
        }, false);
    });
    
    dropZone.addEventListener('drop', (e) => {
        const dt = e.dataTransfer;
        const files = dt.files;
        if (files.length > 0) {
            handleUploadedFile(files[0]);
        }
    });
    
    // drop-zone 自体をクリックしたらファイル選択を開く
    dropZone.addEventListener('click', (e) => {
        if (e.target.tagName !== 'LABEL' && e.target.tagName !== 'INPUT') {
            fileInput.click();
        }
    });
    
    fileInput.addEventListener('change', (e) => {
        if (e.target.files.length > 0) {
            handleUploadedFile(e.target.files[0]);
        }
    });
}

// サーバーへMIDIファイルをアップロードして解析結果を得る
async function handleUploadedFile(file) {
    if (!file) return;
    
    document.getElementById('status-badge').textContent = "Processing...";
    document.getElementById('status-badge').className = "status-badge processing";
    document.getElementById('display-file-name').textContent = file.name;
    
    stopPlayback(); // 現在再生中なら停止
    
    const formData = new FormData();
    formData.append('midi_file', file);
    
    try {
        const response = await fetch('/api/analyze', {
            method: 'POST',
            body: formData
        });
        
        if (response.ok) {
            const data = await response.json();
            loadAnalysisData(data);
        } else {
            const errMsg = await response.text();
            alert(`解析に失敗しました: ${errMsg}`);
            document.getElementById('status-badge').textContent = "Error";
            document.getElementById('status-badge').className = "status-badge error";
        }
    } catch (e) {
        console.error("アップロード解析通信エラー:", e);
        alert("サーバーと通信できません。ローカルサーバーが起動しているか確認してください。");
        document.getElementById('status-badge').textContent = "Error";
        document.getElementById('status-badge').className = "status-badge error";
    }
}
