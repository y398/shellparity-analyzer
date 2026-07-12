// ==========================================================================
// Shell Parity Analyzer - Frontend Application Logic
// ==========================================================================

const VF = Vex.Flow;
const PITCH_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

// アプリケーションのグローバル状態
let appState = {
    ticksPerBeat: 480,
    startTick: 0,   // MIDIのStartマーカーの絶対tick値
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
    chordPositions: [],     // 各コードの描画X座標を保持
    keySignature: 'C',       // 選択された調号（デフォルト：C/Am）
    showRelativeChords: false // コードを相対度数（ディグリーネーム）で表示するかどうか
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
    
    // 調号（Key Signature）セレクトボックスの変更を監視し、楽譜を再描画する
    const keySelect = document.getElementById('key-input');
    if (keySelect) {
        keySelect.value = appState.keySignature;
        keySelect.addEventListener('change', (e) => {
            appState.keySignature = e.target.value;
            renderAll();
        });
    }
    
    // 相対度数表示チェックボックスの変更を監視し、楽譜を再描画する
    const relativeChordInput = document.getElementById('relative-chord-input');
    if (relativeChordInput) {
        relativeChordInput.checked = appState.showRelativeChords;
        relativeChordInput.addEventListener('change', (e) => {
            appState.showRelativeChords = e.target.checked;
            renderAll();
        });
    }
    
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
    appState.startTick = data.start_tick || 0; // Startマーカーの絶対tick（小節境界計算の基点）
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

// 各調（メジャー）ごとの12ピッチクラス(0-11)の音名、臨時記号、オクターブ調整マッピング
// 0=C, 1=C#/Db, 2=D, 3=D#/Eb, 4=E, 5=F, 6=F#/Gb, 7=G, 8=G#/Ab, 9=A, 10=A#/Bb, 11=B
const KEY_MAPS = {
    'C': [
        { step: 'c', acc: null, oct: 0 }, { step: 'c', acc: '#',  oct: 0 }, { step: 'd', acc: null, oct: 0 },
        { step: 'e', acc: 'b',  oct: 0 }, { step: 'e', acc: null, oct: 0 }, { step: 'f', acc: null, oct: 0 },
        { step: 'f', acc: '#',  oct: 0 }, { step: 'g', acc: null, oct: 0 }, { step: 'g', acc: '#',  oct: 0 },
        { step: 'a', acc: null, oct: 0 }, { step: 'b', acc: 'b',  oct: 0 }, { step: 'b', acc: null, oct: 0 }
    ],
    'G': [
        { step: 'c', acc: null, oct: 0 }, { step: 'c', acc: '#',  oct: 0 }, { step: 'd', acc: null, oct: 0 },
        { step: 'e', acc: 'b',  oct: 0 }, { step: 'e', acc: null, oct: 0 }, { step: 'f', acc: 'n',  oct: 0 },
        { step: 'f', acc: null, oct: 0 }, { step: 'g', acc: null, oct: 0 }, { step: 'g', acc: '#',  oct: 0 },
        { step: 'a', acc: null, oct: 0 }, { step: 'b', acc: 'b',  oct: 0 }, { step: 'b', acc: null, oct: 0 }
    ],
    'D': [
        { step: 'c', acc: 'n',  oct: 0 }, { step: 'c', acc: null, oct: 0 }, { step: 'd', acc: null, oct: 0 },
        { step: 'e', acc: 'b',  oct: 0 }, { step: 'e', acc: null, oct: 0 }, { step: 'f', acc: 'n',  oct: 0 },
        { step: 'f', acc: null, oct: 0 }, { step: 'g', acc: null, oct: 0 }, { step: 'g', acc: '#',  oct: 0 },
        { step: 'a', acc: null, oct: 0 }, { step: 'b', acc: 'b',  oct: 0 }, { step: 'b', acc: null, oct: 0 }
    ],
    'A': [
        { step: 'c', acc: 'n',  oct: 0 }, { step: 'c', acc: null, oct: 0 }, { step: 'd', acc: null, oct: 0 },
        { step: 'd', acc: '#',  oct: 0 }, { step: 'e', acc: null, oct: 0 }, { step: 'f', acc: 'n',  oct: 0 },
        { step: 'f', acc: null, oct: 0 }, { step: 'g', acc: 'n',  oct: 0 }, { step: 'g', acc: null, oct: 0 },
        { step: 'a', acc: null, oct: 0 }, { step: 'b', acc: 'b',  oct: 0 }, { step: 'b', acc: null, oct: 0 }
    ],
    'E': [
        { step: 'c', acc: 'n',  oct: 0 }, { step: 'c', acc: null, oct: 0 }, { step: 'd', acc: 'n',  oct: 0 },
        { step: 'd', acc: null, oct: 0 }, { step: 'e', acc: null, oct: 0 }, { step: 'f', acc: 'n',  oct: 0 },
        { step: 'f', acc: null, oct: 0 }, { step: 'g', acc: 'n',  oct: 0 }, { step: 'g', acc: null, oct: 0 },
        { step: 'a', acc: null, oct: 0 }, { step: 'a', acc: '#',  oct: 0 }, { step: 'b', acc: null, oct: 0 }
    ],
    'B': [
        { step: 'c', acc: 'n',  oct: 0 }, { step: 'c', acc: null, oct: 0 }, { step: 'd', acc: 'n',  oct: 0 },
        { step: 'd', acc: null, oct: 0 }, { step: 'e', acc: null, oct: 0 }, { step: 'f', acc: 'n',  oct: 0 },
        { step: 'f', acc: null, oct: 0 }, { step: 'g', acc: 'n',  oct: 0 }, { step: 'g', acc: null, oct: 0 },
        { step: 'a', acc: 'n',  oct: 0 }, { step: 'a', acc: null, oct: 0 }, { step: 'b', acc: null, oct: 0 }
    ],
    'F#': [
        { step: 'c', acc: 'n',  oct: 0 }, { step: 'c', acc: null, oct: 0 }, { step: 'd', acc: 'n',  oct: 0 },
        { step: 'd', acc: null, oct: 0 }, { step: 'e', acc: 'n',  oct: 0 }, { step: 'e', acc: null, oct: 0 },
        { step: 'f', acc: null, oct: 0 }, { step: 'g', acc: 'n',  oct: 0 }, { step: 'g', acc: null, oct: 0 },
        { step: 'a', acc: 'n',  oct: 0 }, { step: 'a', acc: null, oct: 0 }, { step: 'b', acc: null, oct: 0 }
    ],
    'C#': [
        { step: 'b', acc: null, oct: -1 },{ step: 'c', acc: null, oct: 0 }, { step: 'd', acc: 'n',  oct: 0 },
        { step: 'd', acc: null, oct: 0 }, { step: 'e', acc: 'n',  oct: 0 }, { step: 'e', acc: null, oct: 0 },
        { step: 'f', acc: null, oct: 0 }, { step: 'g', acc: 'n',  oct: 0 }, { step: 'g', acc: null, oct: 0 },
        { step: 'a', acc: 'n',  oct: 0 }, { step: 'a', acc: null, oct: 0 }, { step: 'b', acc: 'n',  oct: 0 }
    ],
    'F': [
        { step: 'c', acc: null, oct: 0 }, { step: 'd', acc: 'b',  oct: 0 }, { step: 'd', acc: null, oct: 0 },
        { step: 'e', acc: 'b',  oct: 0 }, { step: 'e', acc: null, oct: 0 }, { step: 'f', acc: null, oct: 0 },
        { step: 'f', acc: '#',  oct: 0 }, { step: 'g', acc: null, oct: 0 }, { step: 'a', acc: 'b',  oct: 0 },
        { step: 'a', acc: null, oct: 0 }, { step: 'b', acc: null, oct: 0 }, { step: 'b', acc: 'n',  oct: 0 }
    ],
    'Bb': [
        { step: 'c', acc: null, oct: 0 }, { step: 'd', acc: 'b',  oct: 0 }, { step: 'd', acc: null, oct: 0 },
        { step: 'e', acc: null, oct: 0 }, { step: 'e', acc: 'n',  oct: 0 }, { step: 'f', acc: null, oct: 0 },
        { step: 'g', acc: 'b',  oct: 0 }, { step: 'g', acc: null, oct: 0 }, { step: 'a', acc: 'b',  oct: 0 },
        { step: 'a', acc: null, oct: 0 }, { step: 'b', acc: null, oct: 0 }, { step: 'b', acc: 'n',  oct: 0 }
    ],
    'Eb': [
        { step: 'c', acc: null, oct: 0 }, { step: 'd', acc: 'b',  oct: 0 }, { step: 'd', acc: null, oct: 0 },
        { step: 'e', acc: null, oct: 0 }, { step: 'e', acc: 'n',  oct: 0 }, { step: 'f', acc: null, oct: 0 },
        { step: 'g', acc: 'b',  oct: 0 }, { step: 'g', acc: null, oct: 0 }, { step: 'a', acc: null, oct: 0 },
        { step: 'a', acc: 'n',  oct: 0 }, { step: 'b', acc: null, oct: 0 }, { step: 'b', acc: 'n',  oct: 0 }
    ],
    'Ab': [
        { step: 'c', acc: null, oct: 0 }, { step: 'd', acc: null, oct: 0 }, { step: 'd', acc: 'n',  oct: 0 },
        { step: 'e', acc: null, oct: 0 }, { step: 'e', acc: 'n',  oct: 0 }, { step: 'f', acc: null, oct: 0 },
        { step: 'g', acc: 'b',  oct: 0 }, { step: 'g', acc: null, oct: 0 }, { step: 'a', acc: null, oct: 0 },
        { step: 'a', acc: 'n',  oct: 0 }, { step: 'b', acc: null, oct: 0 }, { step: 'b', acc: 'n',  oct: 0 }
    ],
    'Db': [
        { step: 'c', acc: null, oct: 0 }, { step: 'd', acc: null, oct: 0 }, { step: 'd', acc: 'n',  oct: 0 },
        { step: 'e', acc: null, oct: 0 }, { step: 'e', acc: 'n',  oct: 0 }, { step: 'f', acc: null, oct: 0 },
        { step: 'g', acc: null, oct: 0 }, { step: 'g', acc: 'n',  oct: 0 }, { step: 'a', acc: null, oct: 0 },
        { step: 'a', acc: 'n',  oct: 0 }, { step: 'b', acc: null, oct: 0 }, { step: 'b', acc: 'n',  oct: 0 }
    ],
    'Gb': [
        { step: 'c', acc: 'n',  oct: 0 }, { step: 'd', acc: null, oct: 0 }, { step: 'd', acc: 'n',  oct: 0 },
        { step: 'e', acc: null, oct: 0 }, { step: 'e', acc: 'n',  oct: 0 }, { step: 'f', acc: null, oct: 0 },
        { step: 'g', acc: null, oct: 0 }, { step: 'g', acc: 'n',  oct: 0 }, { step: 'a', acc: null, oct: 0 },
        { step: 'a', acc: 'n',  oct: 0 }, { step: 'b', acc: null, oct: 0 }, { step: 'c', acc: null, oct: 1 }
    ],
    'Cb': [
        { step: 'c', acc: 'n',  oct: 0 }, { step: 'd', acc: null, oct: 0 }, { step: 'd', acc: 'n',  oct: 0 },
        { step: 'e', acc: null, oct: 0 }, { step: 'f', acc: null, oct: 0 }, { step: 'f', acc: 'n',  oct: 0 },
        { step: 'g', acc: null, oct: 0 }, { step: 'g', acc: 'n',  oct: 0 }, { step: 'a', acc: null, oct: 0 },
        { step: 'a', acc: 'n',  oct: 0 }, { step: 'b', acc: null, oct: 0 }, { step: 'c', acc: null, oct: 1 }
    ]
};

// マイナーキーを対応するメジャーキー（平行調）へマッピングする
const KEY_ALIASES = {
    'Am': 'C', 'Em': 'G', 'Bm': 'D', 'F#m': 'A', 'C#m': 'E', 'G#m': 'B', 'D#m': 'F#', 'A#m': 'C#',
    'Dm': 'F', 'Gm': 'Bb', 'Cm': 'Eb', 'Fm': 'Ab', 'Bbm': 'Db', 'Ebm': 'Gb', 'Abm': 'Cb'
};

// MIDIピッチから調号に基づいたVexFlowキー名と臨時記号を得る関数
function getNoteKeyAndAccidental(midiNote, keySig) {
    const canonicalKey = KEY_ALIASES[keySig] || keySig;
    const map = KEY_MAPS[canonicalKey] || KEY_MAPS['C'];
    const pc = midiNote % 12;
    const entry = map[pc];
    
    const baseOctave = Math.floor(midiNote / 12) - 1;
    const finalOctave = baseOctave + entry.oct;
    
    return {
        key: `${entry.step}/${finalOctave}`,
        accidental: entry.acc
    };
}

// 12音のMIDIノートからVexFlowキー名を取得するヘルパー
function midiNoteToVexKey(midiNote) {
    const pitchNames = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
    const pitchIndex = midiNote % 12;
    const octave = Math.floor(midiNote / 12) - 1;
    let name = pitchNames[pitchIndex];
    return `${name}/${octave}`;
}

// 各調のルート音のピッチクラス定義
const KEY_ROOTS = {
    'C': 0, 'G': 7, 'D': 2, 'A': 9, 'E': 4, 'B': 11, 'F#': 6, 'C#': 1,
    'F': 5, 'Bb': 10, 'Eb': 3, 'Ab': 8, 'Db': 1, 'Gb': 6, 'Cb': 11
};

// コードネームを調号に応じた相対度数（ディグリーネーム）文字列に変換する関数
function getRelativeChordName(chord, keySig) {
    if (!chord) return '';
    const name = chord.detected_name || '';
    if (name === 'N.C.') return 'N.C.';
    
    const canonicalKey = KEY_ALIASES[keySig] || keySig;
    const keyRoot = KEY_ROOTS[canonicalKey] !== undefined ? KEY_ROOTS[canonicalKey] : 0;
    
    // 正規表現で [ルート] [サフィックス] [/ベース] に分解する
    const regex = /^([A-G][#b♯♭]?)([^/]*)(?:\/([A-G][#b♯♭]?))?$/;
    const match = name.match(regex);
    if (!match) return name;
    
    const suffix = match[2];
    const bassName = match[3];
    
    const DEGREE_ROMANS = ['I', '♭II', 'II', '♭III', 'III', 'IV', '♭V', 'V', '♭VI', 'VI', '♭VII', 'VII'];
    
    // ルート音の相対度数をローマ数字に変換する
    const rootDiff = (chord.root_val - keyRoot + 12) % 12;
    const romanRoot = DEGREE_ROMANS[rootDiff];
    
    let result = romanRoot + suffix;
    
    // 分数コードの場合はベース音も同様に変換する
    if (bassName && chord.bass_val !== undefined) {
        const bassDiff = (chord.bass_val - keyRoot + 12) % 12;
        const romanBass = DEGREE_ROMANS[bassDiff];
        result += '/' + romanBass;
    }
    
    return result;
}


// tick数からVexFlow音価文字列と使用ティック数を返すヘルパー関数
// ticks_per_beatを基準に、最も近い小さい標準音価に対応させる。
// 戻り値: { vex: '4', usedTicks: 480 } のようなオブジェクト
function ticksToVexDuration(remainingTicks, tpb) {
    // 支援する音価マップ（長い順に並べる）
    const DURATIONS = [
        { beats: 4,     vex: '1'  }, // 全音符
        { beats: 3,     vex: '2d' }, // 付点2分音符
        { beats: 2,     vex: '2'  }, // 2分音符
        { beats: 1.5,   vex: '4d' }, // 付点4分音符
        { beats: 1,     vex: '4'  }, // 4分音符
        { beats: 0.75,  vex: '8d' }, // 付点8分音符
        { beats: 0.5,   vex: '8'  }, // 8分音符
        { beats: 0.25,  vex: '16' }, // 16分音符
    ];
    for (const d of DURATIONS) {
        const ticks = Math.round(d.beats * tpb);
        if (remainingTicks >= ticks - 1) { // 丸め誤差許容のため-1
            return { vex: d.vex, usedTicks: ticks };
        }
    }
    // 最小単位に切り捨てる
    return { vex: '16', usedTicks: Math.round(0.25 * tpb) };
}

// 楽譜（大譜表）のレンダリング
function renderScore() {
    const container = document.getElementById('score-container');
    container.innerHTML = ''; // クリア
    appState.staveNotePositions = [];
    appState.chordPositions = [];

    const tpb = appState.ticksPerBeat;
    const startTick = appState.startTick;
    // 4/4拍子の1小節のtick数
    const barLenTicks = tpb * 4;

    // 小節の開始・終了tickを返すヘルパー
    const barStartTick = bar => startTick + (bar - 1) * barLenTicks;
    const barEndTick   = bar => startTick + bar * barLenTicks;

    // コンテナのサイズ設定（折り返し表示）
    const staveWidth = 240;
    const barsPerLine = 4;
    const totalLines = Math.ceil(appState.totalBars / barsPerLine);
    const lineHeight = 310;
    const totalWidth = 1050; // 固定幅にして画面内に収める
    const totalHeight = totalLines * lineHeight + 20;

    // VexFlow レンダラーのセットアップ
    const renderer = new VF.Renderer(container, VF.Renderer.Backends.SVG);
    renderer.resize(totalWidth, totalHeight);
    const context = renderer.getContext();
    context.setFont("Arial", 10, "").setBackgroundFillStyle("#eed");

    // 各小節の音符・和音を分類
    const melodyByBar = {};
    const chordsByBar = {};
    for (let bar = 1; bar <= appState.totalBars; bar++) {
        melodyByBar[bar] = appState.melody.filter(m => m.bar === bar);
        chordsByBar[bar] = appState.chords.filter(c => c.bar === bar);
    }

    // 小節をまたぐ音符のタイを管理するリスト
    // { toBar, key, melodyIndex, noteObj } の形式で次小節最初の音符と接続する
    let pendingTies = []; // { bar, key, remainTicks, origMelodyIndex }
    // 小節をまたぐコードのタイを管理するリスト
    let pendingBassChords = []; // { bar, keys, remainTicks, prevNote, detectedName, chordData }

    // 小節ごとに描画
    for (let bar = 1; bar <= appState.totalBars; bar++) {
        const col = (bar - 1) % barsPerLine;
        const line = Math.floor((bar - 1) / barsPerLine);
        const isFirstOfLine = (col === 0);

        // 各小節の描画位置 (X, Y) 計算
        const x = isFirstOfLine ? 10 : 320 + (col - 1) * staveWidth;
        const width = isFirstOfLine ? staveWidth + 70 : staveWidth;
        const yTreble = 15 + line * lineHeight;
        const yBass = 135 + line * lineHeight;

        // 譜表（Stave）の生成
        const staveTreble = new VF.Stave(x, yTreble, width);
        const staveBass   = new VF.Stave(x, yBass, width);

        if (isFirstOfLine) {
            staveTreble.addClef("treble").addTimeSignature("4/4").addKeySignature(appState.keySignature);
            staveBass.addClef("bass").addTimeSignature("4/4").addKeySignature(appState.keySignature);
        }

        staveTreble.setContext(context).draw();
        staveBass.setContext(context).draw();

        // 各行の開始時に大括弧（Brace）と開始小節線を引く
        if (isFirstOfLine) {
            new VF.StaveConnector(staveTreble, staveBass)
                .setType(VF.StaveConnector.type.BRACE)
                .setContext(context).draw();
            new VF.StaveConnector(staveTreble, staveBass)
                .setType(VF.StaveConnector.type.SINGLE)
                .setContext(context).draw();
        }

        // 小節終わりの線
        const connectorType = (bar === appState.totalBars)
            ? VF.StaveConnector.type.DOUBLE
            : VF.StaveConnector.type.SINGLE;
        new VF.StaveConnector(staveTreble, staveBass)
            .setType(connectorType)
            .setContext(context).draw();

        // =====================================================================
        // --- メロディ（Treble）ノートの構築 ---
        // 量子化を廃止し、MIDIの実際のdurationから音価を計算する
        // =====================================================================
        const barMelody = [...melodyByBar[bar]].sort((a, b) => a.tick - b.tick);
        let trebleNotes = [];
        // タイ接続用：{ prevNote, key, melodyIndex } のリスト
        let tieTargets = []; // この小節内で接続の必要なタイ情報

        // 前小節からのタイ引き継ぎ処理
        let myPendingTies = pendingTies.filter(t => t.bar === bar);
        pendingTies = pendingTies.filter(t => t.bar !== bar);

        // カーソル：現在小節内の絶対tick値
        let cursorTick = barStartTick(bar);

        // 前小節から持ち越した音符を先头に配置する
        for (const pt of myPendingTies) {
            let rem = pt.remainTicks;
            let firstPart = true;
            while (rem > 0 && cursorTick < barEndTick(bar)) {
                const avail = barEndTick(bar) - cursorTick;
                const { vex, usedTicks } = ticksToVexDuration(Math.min(rem, avail), tpb);
                const sn = new VF.StaveNote({ clef: "treble", keys: [pt.key], duration: vex });
                if (pt.accidental) sn.addModifier(new VF.Accidental(pt.accidental), 0);
                if (vex.includes('d')) sn.addModifier(new VF.Dot(), 0);

                if (firstPart) {
                    // 改行（折り返し）の最初の小節である場合はタイの描画をスキップする。
                    const isNewLine = ((bar - 1) % barsPerLine === 0);
                    if (!isNewLine) {
                        // 前小節最後の音符とタイで結ぶ
                        tieTargets.push({ prevNote: pt.prevNote, nextNote: sn, indices: [0] });
                    }
                    firstPart = false;
                }
                // 同じ音価が分割される場合（設計上まれ）
                // 小節内分割のタイは前の音符を記憑していれば添加できる
                trebleNotes.push(sn);
                rem -= usedTicks;
                cursorTick += usedTicks;

                if (rem > 0 && cursorTick >= barEndTick(bar)) {
                    // また小節をまたぐ
                    pendingTies.push({
                        bar: bar + 1,
                        key: pt.key,
                        remainTicks: rem,
                        prevNote: sn,
                        origMelodyIndex: pt.origMelodyIndex,
                        accidental: pt.accidental
                    });
                    rem = 0;
                }
            }
        }

        // メロディ音符を小節内のカーソルに従って配置する
        for (const m of barMelody) {
            const noteTick = m.tick;

            // カーソルから音符開始までの空きに休符を挿入する
            if (noteTick > cursorTick + 10) { // 10tick以上の空きのみ休符化（小さなタイミング誤差を無視）
                let restTicks = noteTick - cursorTick;
                while (restTicks > 0 && cursorTick < barEndTick(bar)) {
                    const avail = barEndTick(bar) - cursorTick;
                    const { vex, usedTicks } = ticksToVexDuration(Math.min(restTicks, avail), tpb);
                    trebleNotes.push(new VF.StaveNote({ clef: "treble", keys: ["b/4"], duration: vex + 'r' }));
                    restTicks -= usedTicks;
                    cursorTick += usedTicks;
                }
            }

            // 音符の小節内有効tick数を計算する（小節をまたぐ場合は小節内分のみ）
            const noteEndAbsTick = m.tick + m.duration;
            const inBarTicks = Math.min(noteEndAbsTick, barEndTick(bar)) - noteTick;
            const { key, accidental } = getNoteKeyAndAccidental(m.note, appState.keySignature);
            const origIndex = appState.melody.indexOf(m);

            // 音符を小節内に分割して配置する
            let noteTicsLeft = inBarTicks;
            let prevSn = null;
            while (noteTicsLeft > 0 && cursorTick < barEndTick(bar)) {
                const avail = barEndTick(bar) - cursorTick;
                const { vex, usedTicks } = ticksToVexDuration(Math.min(noteTicsLeft, avail), tpb);
                const sn = new VF.StaveNote({ clef: "treble", keys: [key], duration: vex });
                if (accidental) sn.addModifier(new VF.Accidental(accidental), 0);
                if (vex.includes('d')) sn.addModifier(new VF.Dot(), 0);

                // 小節内で分割された場合はタイで接続する
                if (prevSn) {
                    tieTargets.push({ prevNote: prevSn, nextNote: sn, indices: [0] });
                }

                // 再生同期用X座標保持（分割先頭の音符のみ登録）
                if (prevSn === null) {
                    sn.melodyIndex = origIndex;
                    sn.noteId = `melody-note-${m.tick}`;
                }

                trebleNotes.push(sn);
                prevSn = sn;
                noteTicsLeft -= usedTicks;
                cursorTick += usedTicks;
            }

            // 小節をまたぐ音符を次小節へ持ち越す
            const crossTicks = noteEndAbsTick - barEndTick(bar);
            if (crossTicks > 0 && prevSn !== null) {
                pendingTies.push({
                    bar: bar + 1,
                    key,
                    remainTicks: crossTicks,
                    prevNote: prevSn,
                    origMelodyIndex: origIndex,
                    accidental
                });
            }

            cursorTick = Math.min(noteTick + inBarTicks, barEndTick(bar));
        }

        // 小節末尾の残りを休符で埋める
        let tailTicks = barEndTick(bar) - cursorTick;
        while (tailTicks > 5) {
            const { vex, usedTicks } = ticksToVexDuration(tailTicks, tpb);
            trebleNotes.push(new VF.StaveNote({ clef: "treble", keys: ["b/4"], duration: vex + 'r' }));
            tailTicks -= usedTicks;
        }

        // =====================================================================
        // --- コード（Bass）ノートの構築 ---
        // 小節内のコードを実音価で配置し、小節をまたぐ場合はタイで接続する
        // =====================================================================
        const barChords = [...chordsByBar[bar]].sort((a, b) => a.tick - b.tick);
        let bassNotes = [];

        // 前小節からの持ち越しコードの抽出
        let myPendingChords = pendingBassChords.filter(p => p.bar === bar);
        pendingBassChords = pendingBassChords.filter(p => p.bar !== bar);

        let bassCursor = barStartTick(bar);

        // 1. 持ち越しコードの配置
        for (const pc of myPendingChords) {
            let rem = pc.remainTicks;
            let firstPart = true;
            while (rem > 0 && bassCursor < barEndTick(bar)) {
                const avail = barEndTick(bar) - bassCursor;
                const { vex, usedTicks } = ticksToVexDuration(Math.min(rem, avail), tpb);
                const chordNote = new VF.StaveNote({ clef: "bass", keys: pc.keys, duration: vex });
                
                // アクシデンタルと付点の適用
                pc.keys.forEach((k, idx) => {
                    const acc = pc.accidentals ? pc.accidentals[idx] : null;
                    if (acc) chordNote.addModifier(new VF.Accidental(acc), idx);
                });
                if (vex.includes('d')) {
                    for (let idx = 0; idx < pc.keys.length; idx++) {
                        chordNote.addModifier(new VF.Dot(), idx);
                    }
                }

                if (firstPart) {
                    // 前小節最後の音符とタイで結ぶ（改行をまたがない場合のみ）
                    const isNewLine = ((bar - 1) % barsPerLine === 0);
                    if (!isNewLine) {
                        const indices = pc.keys.map((_, idx) => idx);
                        tieTargets.push({ prevNote: pc.prevNote, nextNote: chordNote, indices });
                    }
                    firstPart = false;
                }

                bassNotes.push(chordNote);
                rem -= usedTicks;
                bassCursor += usedTicks;

                if (rem > 0 && bassCursor >= barEndTick(bar)) {
                    // さらに次の小節へ持ち越す
                    pendingBassChords.push({
                        bar: bar + 1,
                        keys: pc.keys,
                        remainTicks: rem,
                        prevNote: chordNote,
                        detectedName: pc.detectedName,
                        chordData: pc.chordData,
                        accidentals: pc.accidentals
                    });
                    rem = 0;
                }
            }
        }

        // 2. 新規コードの配置
        for (const c of barChords) {
            // コード開始までの空きを休符で埋める
            if (c.tick > bassCursor + 10) {
                let restTicks = c.tick - bassCursor;
                while (restTicks > 0 && bassCursor < barEndTick(bar)) {
                    const avail = barEndTick(bar) - bassCursor;
                    const { vex, usedTicks } = ticksToVexDuration(Math.min(restTicks, avail), tpb);
                    bassNotes.push(new VF.StaveNote({ clef: "bass", keys: ["d/3"], duration: vex + 'r' }));
                    restTicks -= usedTicks;
                    bassCursor += usedTicks;
                }
            }

            const noteDataList = c.notes.map(n => getNoteKeyAndAccidental(n, appState.keySignature));
            const keys = noteDataList.map(nd => nd.key);
            const noteEndAbsTick = c.tick + c.duration;
            const inBarTicks = Math.min(noteEndAbsTick, barEndTick(bar)) - c.tick;

            let noteTicksLeft = inBarTicks;
            let prevSn = null;
            let isFirstNoteOfChord = true;

            while (noteTicksLeft > 0 && bassCursor < barEndTick(bar)) {
                const avail = barEndTick(bar) - bassCursor;
                const { vex, usedTicks } = ticksToVexDuration(Math.min(noteTicksLeft, avail), tpb);
                const chordNote = new VF.StaveNote({ clef: "bass", keys, duration: vex });

                // アクシデンタルと付点の適用
                noteDataList.forEach((nd, idx) => {
                    if (nd.accidental) chordNote.addModifier(new VF.Accidental(nd.accidental), idx);
                });
                if (vex.includes('d')) {
                    for (let idx = 0; idx < keys.length; idx++) {
                        chordNote.addModifier(new VF.Dot(), idx);
                    }
                }

                // 小節内分割時のタイの接続
                if (prevSn) {
                    const indices = keys.map((_, idx) => idx);
                    tieTargets.push({ prevNote: prevSn, nextNote: chordNote, indices });
                }

                // 再生座標保存等のための情報付与（分割先頭のみ）
                if (isFirstNoteOfChord) {
                    chordNote.chordData = c;
                    chordNote.noteId = `chord-note-${c.tick}`;
                    isFirstNoteOfChord = false;
                }

                bassNotes.push(chordNote);
                prevSn = chordNote;
                noteTicksLeft -= usedTicks;
                bassCursor += usedTicks;
            }

            // 次の小節へ持ち越す
            const crossTicks = noteEndAbsTick - barEndTick(bar);
            if (crossTicks > 0 && prevSn !== null) {
                pendingBassChords.push({
                    bar: bar + 1,
                    keys,
                    remainTicks: crossTicks,
                    prevNote: prevSn,
                    detectedName: c.detected_name || 'N.C.',
                    chordData: c,
                    accidentals: noteDataList.map(nd => nd.accidental)
                });
            }

            bassCursor = Math.min(c.tick + inBarTicks, barEndTick(bar));
        }

        // 3. 小節の残り時間を休符で埋める
        let bassTailTicks = barEndTick(bar) - bassCursor;
        while (bassTailTicks > 5) {
            const { vex, usedTicks } = ticksToVexDuration(bassTailTicks, tpb);
            bassNotes.push(new VF.StaveNote({ clef: "bass", keys: ["d/3"], duration: vex + 'r' }));
            bassTailTicks -= usedTicks;
        }

        // 何もない小節（新規コードも持ち越しもない）は全休符
        if (bassNotes.length === 0) {
            bassNotes.push(new VF.StaveNote({ clef: "bass", keys: ["d/3"], duration: "1r" }));
        }

        // =====================================================================
        // フォーマットと描画
        // =====================================================================
        try {
            const voiceTreble = new VF.Voice({ num_beats: 4, beat_value: 4 }).setStrict(false).addTickables(trebleNotes);
            const voiceBass   = new VF.Voice({ num_beats: 4, beat_value: 4 }).setStrict(false).addTickables(bassNotes);

            const formatter = new VF.Formatter().joinVoices([voiceTreble, voiceBass]);
            formatter.format([voiceTreble, voiceBass], width - (isFirstOfLine ? 80 : 20));

            voiceTreble.draw(context, staveTreble);
            voiceBass.draw(context, staveBass);

            // タイの描画（小節内分割タイ）
            for (const t of tieTargets) {
                try {
                    new VF.StaveTie({
                        first_note: t.prevNote,
                        last_note:  t.nextNote,
                        first_indices: t.indices,
                        last_indices:  t.indices,
                    }).setContext(context).draw();
                } catch (_) {}
            }

            // 各メロディノートの絶対描画座標（X, Y）を保存する
            trebleNotes.forEach(sn => {
                if (sn.melodyIndex !== undefined) {
                    // 音符の頭（Notehead）の正確な中心X座標を取得する。
                    // 臨時記号や余白による getAbsoluteX() の左ずれを補正する。
                    let noteX = sn.getAbsoluteX();
                    if (sn.getNoteHeadBeginX && sn.getNoteHeadEndX) {
                        noteX = (sn.getNoteHeadBeginX() + sn.getNoteHeadEndX()) / 2;
                    } else if (sn.getNoteHeadBeginX) {
                        noteX = sn.getNoteHeadBeginX() + 6; // Noteheadの一般的な半幅をオフセットする。
                    }

                    appState.staveNotePositions.push({
                        index: sn.melodyIndex,
                        x: noteX,
                        y: yTreble, // 上下位置は一定（行上端）に保つ
                        tick: appState.melody[sn.melodyIndex].tick
                    });
                }
            });

            // 各コードの絶対描画座標（X, Y）を保存する
            bassNotes.forEach(bn => {
                if (bn.chordData !== undefined) {
                    // コード音符の頭の正確な中心X座標を取得する。
                    let noteX = bn.getAbsoluteX();
                    if (bn.getNoteHeadBeginX && bn.getNoteHeadEndX) {
                        noteX = (bn.getNoteHeadBeginX() + bn.getNoteHeadEndX()) / 2;
                    } else if (bn.getNoteHeadBeginX) {
                        noteX = bn.getNoteHeadBeginX() + 6;
                    }

                    appState.chordPositions.push({
                        tick: bn.chordData.tick,
                        x: noteX,
                        y: yBass + 130, // ヘ音記号の下部（コードバッジのY座標）
                        name: bn.chordData.detected_name || 'N.C.',
                        chordData: bn.chordData
                    });
                }
            });
        } catch (e) {
            console.error("VexFlow 描画エラー (Bar " + bar + "):", e);
        }
    }

    // 小節指向タイ（小節をまたぐタイ）は pendingTies のシステムで次小節先頭で処理されるため、\n    // 全小節描画後に残った未表示のタイをまとめて描画することはできないため略す。
    // （最後の小節またぎのタイは西洋楽譜惣慣上、明示されないことも多い）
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
        const y = pos.y !== undefined ? pos.y : 15; // 保存された一定のY座標（yTreble）を使用する
        
        const overlay = document.createElement('div');
        overlay.className = 'note-overlay';
        overlay.style.left = `${x}px`;
        overlay.style.top = `${y}px`;
        overlay.style.pointerEvents = 'auto'; // クリックイベントを反応させる
        overlay.style.cursor = 'pointer';
        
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

        // クリックで再生位置をシーク
        overlay.addEventListener('click', () => {
            seekToTick(m.tick);
        });
        
        overlayContainer.appendChild(overlay);
    });
    
    // 2. 各コードに対するコード名バッジの描画
    // chordPositions の絶対X座標（SVG内）にpadding分を加算して配置する
    appState.chordPositions.forEach(pos => {
        const x = pos.x + paddingLeft; // paddingLeft分を加算してずれを補正する
        const y = pos.y !== undefined ? pos.y : 265; // 保存されたY座標を使用する
        
        const badge = document.createElement('div');
        badge.className = 'code-badge-overlay';
        badge.style.left = `${x}px`;
        badge.style.top = `${y}px`;
        badge.style.pointerEvents = 'auto'; // クリックイベントを反応させる
        badge.style.cursor = 'pointer';
        
        // 相対度数表示の切り替え
        if (appState.showRelativeChords && pos.chordData) {
            badge.textContent = getRelativeChordName(pos.chordData, appState.keySignature);
        } else {
            badge.textContent = pos.name || 'N.C.';
        }

        // クリックで再生位置をシーク
        badge.addEventListener('click', () => {
            seekToTick(pos.tick);
        });
        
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
    
    // 起動時に即座に現在の再生位置の音をスケジュールする。
    // これにより、シークした直後や再生開始直後の音がスキップされるのを防ぐ。
    const ticksPerSec = (appState.tempo / 60) * appState.ticksPerBeat;
    scheduleNotes(startTick, ticksPerSec);
    updatePlaybackIndicator(startTick);
    
    // スケジューラータイマーの起動（50ms間隔で走査）
    appState.playbackTimer = setInterval(() => {
        const elapsedSec = appState.audioCtx.currentTime - startTime;
        // tick換算
        // 1秒あたりのbeats = BPM / 60
        // 1秒あたりのticks = (BPM / 60) * ticksPerBeat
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

// 任意のtick位置へシーク（再生位置変更）する
function seekToTick(targetTick) {
    const wasPlaying = appState.isPlaying;
    if (wasPlaying) {
        pausePlayback();
    }
    
    appState.playbackPosition = targetTick;
    updatePlaybackIndicator(targetTick);
    
    if (wasPlaying) {
        startPlayback();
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
    if (bestX > 0 && closestMelodyIdx !== -1) {
        playbar.style.left = `${bestX}px`;
        const bestPos = appState.staveNotePositions.find(p => p.index === closestMelodyIdx);
        if (bestPos && bestPos.y !== undefined) {
            playbar.style.top = `${bestPos.y}px`;
            playbar.style.height = `240px`; // 1システムの高さに合わせる
        }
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
