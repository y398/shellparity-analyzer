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

// 12音のMIDIノートからVexFlowキー名を取得するヘルパー
function midiNoteToVexKey(midiNote) {
    const pitchNames = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
    const pitchIndex = midiNote % 12;
    const octave = Math.floor(midiNote / 12) - 1;
    let name = pitchNames[pitchIndex];
    // VexFlowではシャープはそのまま # を付ける
    return `${name}/${octave}`;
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
    // 4/4\u62cd\u5b50\u306e1\u5c0f\u7bc0\u306etick\u6570
    const barLenTicks = tpb * 4;

    // \u5c0f\u7bc0\u306e\u958b\u59cb\u30fb\u7d42\u4e86tick\u3092\u8fd4\u3059\u30d8\u30eb\u30d1\u30fc
    const barStartTick = bar => startTick + (bar - 1) * barLenTicks;
    const barEndTick   = bar => startTick + bar * barLenTicks;

    // \u30b3\u30f3\u30c6\u30ca\u306e\u30b5\u30a4\u30ba\u8a2d\u5b9a
    const staveWidth = 240;
    const totalWidth = staveWidth * appState.totalBars + 100;

    // VexFlow \u30ec\u30f3\u30c0\u30e9\u30fc\u306e\u30bb\u30c3\u30c8\u30a2\u30c3\u30d7
    const renderer = new VF.Renderer(container, VF.Renderer.Backends.SVG);
    renderer.resize(totalWidth, 310); // \u30b3\u30fc\u30c9\u30d0\u30c3\u30b8\u8868\u793a\u306e\u305f\u3081\u9ad8\u3055\u3092310\u306b\u62e1\u5f35\u3059\u308b
    const context = renderer.getContext();
    context.setFont("Arial", 10, "").setBackgroundFillStyle("#eed");

    // \u5404\u5c0f\u7bc0\u306e\u97f3\u7b26\u30fb\u548c\u97f3\u3092\u5206\u985e
    const melodyByBar = {};
    const chordsByBar = {};
    for (let bar = 1; bar <= appState.totalBars; bar++) {
        melodyByBar[bar] = appState.melody.filter(m => m.bar === bar);
        chordsByBar[bar] = appState.chords.filter(c => c.bar === bar);
    }

    // \u5c0f\u7bc0\u3092\u307e\u305f\u3050\u97f3\u7b26\u306e\u30bf\u30a4\u3092\u7ba1\u7406\u3059\u308b\u30ea\u30b9\u30c8
    // { toBar, key, melodyIndex, noteObj } \u306e\u5f62\u5f0f\u3067\u6b21\u5c0f\u7bc0\u6700\u521d\u306e\u97f3\u7b26\u3068\u63a5\u7d9a\u3059\u308b
    let pendingTies = []; // { bar, key, remainTicks, origMelodyIndex }

    // \u5c0f\u7bc0\u3054\u3068\u306b\u63cf\u753b
    for (let bar = 1; bar <= appState.totalBars; bar++) {
        const isFirst = (bar === 1);
        const x = isFirst ? 10 : 80 + (bar - 1) * staveWidth;
        const width = isFirst ? staveWidth + 70 : staveWidth;

        // \u8b5c\u8868\uff08Stave\uff09\u306e\u751f\u6210
        const staveTreble = new VF.Stave(x, 15, width);
        const staveBass   = new VF.Stave(x, 135, width);

        if (isFirst) {
            staveTreble.addClef("treble").addTimeSignature("4/4");
            staveBass.addClef("bass").addTimeSignature("4/4");
        }

        staveTreble.setContext(context).draw();
        staveBass.setContext(context).draw();

        // \u5927\u62ec\u5f27\uff08Brace\uff09\u3068\u958b\u59cb\u5c0f\u7bc0\u7dda
        if (isFirst) {
            new VF.StaveConnector(staveTreble, staveBass)
                .setType(VF.StaveConnector.type.BRACE)
                .setContext(context).draw();
            new VF.StaveConnector(staveTreble, staveBass)
                .setType(VF.StaveConnector.type.SINGLE)
                .setContext(context).draw();
        }

        // \u5c0f\u7bc0\u7d42\u308f\u308a\u306e\u7dda
        const connectorType = (bar === appState.totalBars)
            ? VF.StaveConnector.type.DOUBLE
            : VF.StaveConnector.type.SINGLE;
        new VF.StaveConnector(staveTreble, staveBass)
            .setType(connectorType)
            .setContext(context).draw();

        // =====================================================================
        // --- \u30e1\u30ed\u30c7\u30a3\uff08Treble\uff09\u30ce\u30fc\u30c8\u306e\u69cb\u7bc9 ---
        // \u91cf\u5b50\u5316\u3092\u5ec3\u6b62\u3057\u3001MIDI\u306e\u5b9f\u969b\u306eduration\u304b\u3089\u97f3\u4fa1\u3092\u8a08\u7b97\u3059\u308b
        // =====================================================================
        const barMelody = [...melodyByBar[bar]].sort((a, b) => a.tick - b.tick);
        let trebleNotes = [];
        // \u30bf\u30a4\u63a5\u7d9a\u7528\uff1a{ prevNote, key, melodyIndex } \u306e\u30ea\u30b9\u30c8
        let tieTargets = []; // \u3053\u306e\u5c0f\u7bc0\u5185\u3067\u63a5\u7d9a\u306e\u5fc5\u8981\u306a\u30bf\u30a4\u60c5\u5831

        // \u524d\u5c0f\u7bc0\u304b\u3089\u306e\u30bf\u30a4\u5f15\u304d\u7d99\u304e\u51e6\u7406
        let myPendingTies = pendingTies.filter(t => t.bar === bar);
        pendingTies = pendingTies.filter(t => t.bar !== bar);

        // \u30ab\u30fc\u30bd\u30eb\uff1a\u73fe\u5728\u5c0f\u7bc0\u5185\u306e\u7d76\u5bfetick\u5024
        let cursorTick = barStartTick(bar);

        // \u524d\u5c0f\u7bc0\u304b\u3089\u6301\u3061\u8d8a\u3057\u305f\u97f3\u7b26\u3092\u5148\u5934\u306b\u914d\u7f6e\u3059\u308b
        for (const pt of myPendingTies) {
            let rem = pt.remainTicks;
            let firstPart = true;
            while (rem > 0 && cursorTick < barEndTick(bar)) {
                const avail = barEndTick(bar) - cursorTick;
                const { vex, usedTicks } = ticksToVexDuration(Math.min(rem, avail), tpb);
                const sn = new VF.StaveNote({ clef: "treble", keys: [pt.key], duration: vex });
                if (pt.key.includes('#')) sn.addModifier(new VF.Accidental('#'), 0);
                else if (pt.key.includes('b') && pt.key !== 'b/4') sn.addModifier(new VF.Accidental('b'), 0);

                if (firstPart) {
                    // \u524d\u5c0f\u7bc0\u6700\u5f8c\u306e\u97f3\u7b26\u3068\u30bf\u30a4\u3067\u7d50\u3076
                    tieTargets.push({ prevNote: pt.prevNote, nextNote: sn, indices: [0] });
                    firstPart = false;
                }
                // \u540c\u3058\u97f3\u4fa1\u304c\u5206\u5272\u3055\u308c\u308b\u5834\u5408\uff08\u8a2d\u8a08\u4e0a\u307e\u308c\uff09
                // \u5c0f\u7bc0\u5185\u5206\u5272\u306e\u30bf\u30a4\u306f\u524d\u306e\u97f3\u7b26\u3092\u8a18\u6191\u3057\u3066\u3044\u308c\u3070\u6dfb\u52a0\u3067\u304d\u308b
                trebleNotes.push(sn);
                rem -= usedTicks;
                cursorTick += usedTicks;

                if (rem > 0 && cursorTick >= barEndTick(bar)) {
                    // \u307e\u305f\u5c0f\u7bc0\u3092\u307e\u305f\u3050
                    pendingTies.push({ bar: bar + 1, key: pt.key, remainTicks: rem, prevNote: sn, origMelodyIndex: pt.origMelodyIndex });
                    rem = 0;
                }
            }
        }

        // \u30e1\u30ed\u30c7\u30a3\u97f3\u7b26\u3092\u5c0f\u7bc0\u5185\u306e\u30ab\u30fc\u30bd\u30eb\u306b\u5f93\u3063\u3066\u914d\u7f6e\u3059\u308b
        for (const m of barMelody) {
            const noteTick = m.tick;

            // \u30ab\u30fc\u30bd\u30eb\u304b\u3089\u97f3\u7b26\u958b\u59cb\u307e\u3067\u306e\u7a7a\u304d\u306b\u4f11\u7b26\u3092\u633f\u5165\u3059\u308b
            if (noteTick > cursorTick + 10) { // 10tick\u4ee5\u4e0a\u306e\u7a7a\u304d\u306e\u307f\u4f11\u7b26\u5316\uff08\u5c0f\u3055\u306a\u30bf\u30a4\u30df\u30f3\u30b0\u8aa4\u5dee\u3092\u7121\u8996\uff09
                let restTicks = noteTick - cursorTick;
                while (restTicks > 0 && cursorTick < barEndTick(bar)) {
                    const avail = barEndTick(bar) - cursorTick;
                    const { vex, usedTicks } = ticksToVexDuration(Math.min(restTicks, avail), tpb);
                    trebleNotes.push(new VF.StaveNote({ clef: "treble", keys: ["b/4"], duration: vex + 'r' }));
                    restTicks -= usedTicks;
                    cursorTick += usedTicks;
                }
            }

            // \u97f3\u7b26\u306e\u5c0f\u7bc0\u5185\u6709\u52b9tick\u6570\u3092\u8a08\u7b97\u3059\u308b\uff08\u5c0f\u7bc0\u3092\u307e\u305f\u3050\u5834\u5408\u306f\u5c0f\u7bc0\u5185\u5206\u306e\u307f\uff09
            const noteEndAbsTick = m.tick + m.duration;
            const inBarTicks = Math.min(noteEndAbsTick, barEndTick(bar)) - noteTick;
            const key = midiNoteToVexKey(m.note);
            const origIndex = appState.melody.indexOf(m);

            // \u97f3\u7b26\u3092\u5c0f\u7bc0\u5185\u306b\u5206\u5272\u3057\u3066\u914d\u7f6e\u3059\u308b
            let noteTicsLeft = inBarTicks;
            let prevSn = null;
            while (noteTicsLeft > 0 && cursorTick < barEndTick(bar)) {
                const avail = barEndTick(bar) - cursorTick;
                const { vex, usedTicks } = ticksToVexDuration(Math.min(noteTicsLeft, avail), tpb);
                const sn = new VF.StaveNote({ clef: "treble", keys: [key], duration: vex });
                if (key.includes('#')) sn.addModifier(new VF.Accidental('#'), 0);
                else if (key.includes('b') && !key.startsWith('b/')) sn.addModifier(new VF.Accidental('b'), 0);

                // \u5c0f\u7bc0\u5185\u3067\u5206\u5272\u3055\u308c\u305f\u5834\u5408\u306f\u30bf\u30a4\u3067\u63a5\u7d9a\u3059\u308b
                if (prevSn) {
                    tieTargets.push({ prevNote: prevSn, nextNote: sn, indices: [0] });
                }

                // \u518d\u751f\u540c\u671f\u7528X\u5ea7\u6a19\u4fdd\u6301\uff08\u5206\u5272\u5148\u982d\u306e\u97f3\u7b26\u306e\u307f\u767b\u9332\uff09
                if (prevSn === null) {
                    sn.melodyIndex = origIndex;
                    sn.noteId = `melody-note-${m.tick}`;
                }

                trebleNotes.push(sn);
                prevSn = sn;
                noteTicsLeft -= usedTicks;
                cursorTick += usedTicks;
            }

            // \u5c0f\u7bc0\u3092\u307e\u305f\u3050\u97f3\u7b26\u3092\u6b21\u5c0f\u7bc0\u3078\u6301\u3061\u8d8a\u3059
            const crossTicks = noteEndAbsTick - barEndTick(bar);
            if (crossTicks > 0 && prevSn !== null) {
                pendingTies.push({ bar: bar + 1, key, remainTicks: crossTicks, prevNote: prevSn, origMelodyIndex: origIndex });
            }

            cursorTick = Math.min(noteTick + inBarTicks, barEndTick(bar));
        }

        // \u5c0f\u7bc0\u672b\u5c3e\u306e\u6b8b\u308a\u3092\u4f11\u7b26\u3067\u57cb\u3081\u308b
        let tailTicks = barEndTick(bar) - cursorTick;
        while (tailTicks > 5) {
            const { vex, usedTicks } = ticksToVexDuration(tailTicks, tpb);
            trebleNotes.push(new VF.StaveNote({ clef: "treble", keys: ["b/4"], duration: vex + 'r' }));
            tailTicks -= usedTicks;
        }

        // =====================================================================
        // --- \u30b3\u30fc\u30c9\uff08Bass\uff09\u30ce\u30fc\u30c8\u306e\u69cb\u7bc9 ---
        // \u5c0f\u7bc0\u5185\u306e\u5168\u30b3\u30fc\u30c9\u3092\u6b21\u306e\u30b3\u30fc\u30c9\u307e\u3067\u306e\u9593\u9694\u304b\u3089\u97f3\u4fa1\u3092\u8a08\u7b97\u3057\u3066\u914d\u7f6e\u3059\u308b
        // =====================================================================
        const barChords = [...chordsByBar[bar]].sort((a, b) => a.tick - b.tick);
        let bassNotes = [];

        if (barChords.length > 0) {
            let bassCursor = barStartTick(bar);

            barChords.forEach((c, i) => {
                // \u6b21\u306e\u30b3\u30fc\u30c9\u3082\u3057\u304f\u306f\u5c0f\u7bc0\u7d42\u4e86\u307e\u3067\u306e\u9593\u9694\u3092\u8a08\u7b97\u3059\u308b
                const nextTick = (i + 1 < barChords.length)
                    ? barChords[i + 1].tick
                    : barEndTick(bar);
                const chordTicks = Math.max(nextTick - c.tick, tpb / 4); // \u6700\u4f4e16\u5206\u97f3\u7b26\u5206
                const keys = c.notes.map(n => midiNoteToVexKey(n));

                // \u97f3\u4fa1\u3092\u8a08\u7b97\u3059\u308b\uff08\u8907\u6570\u97f3\u4fa1\u306b\u5206\u5272\u3055\u308c\u308b\u5834\u5408\u306f\u6700\u521d\u306e\u307f\u4f7f\u7528\uff09
                const { vex } = ticksToVexDuration(Math.min(chordTicks, barEndTick(bar) - c.tick), tpb);

                const chordNote = new VF.StaveNote({ clef: "bass", keys, duration: vex });

                // \u30a2\u30af\u30b7\u30c7\u30f3\u30bf\u30eb\u306e\u8ffd\u52a0\u3092\u3059\u308b
                keys.forEach((k, idx) => {
                    if (k.includes('#')) chordNote.addModifier(new VF.Accidental('#'), idx);
                    else if (k.includes('b') && !k.startsWith('b/')) chordNote.addModifier(new VF.Accidental('b'), idx);
                });

                chordNote.chordData = c;
                chordNote.noteId = `chord-note-${c.tick}`;
                bassNotes.push(chordNote);
                bassCursor += chordTicks;
            });

            // \u5c0f\u7bc0\u672b\u5c3e\u306e\u6b8b\u308a\u3092\u4f11\u7b26\u3067\u57cb\u3081\u308b
            let bassLeft = barEndTick(bar) - bassCursor;
            while (bassLeft > 5) {
                const { vex, usedTicks } = ticksToVexDuration(bassLeft, tpb);
                bassNotes.push(new VF.StaveNote({ clef: "bass", keys: ["d/3"], duration: vex + 'r' }));
                bassLeft -= usedTicks;
            }
        } else {
            // \u30b3\u30fc\u30c9\u304c\u306a\u3044\u5c0f\u7bc0\u306f\u5168\u4f11\u7b26\u306b\u3059\u308b
            bassNotes.push(new VF.StaveNote({ clef: "bass", keys: ["d/3"], duration: "1r" }));
        }

        // =====================================================================
        // \u30d5\u30a9\u30fc\u30de\u30c3\u30c8\u3068\u63cf\u753b
        // =====================================================================
        try {
            const voiceTreble = new VF.Voice({ num_beats: 4, beat_value: 4 }).setStrict(false).addTickables(trebleNotes);
            const voiceBass   = new VF.Voice({ num_beats: 4, beat_value: 4 }).setStrict(false).addTickables(bassNotes);

            const formatter = new VF.Formatter().joinVoices([voiceTreble, voiceBass]);
            formatter.format([voiceTreble, voiceBass], width - (isFirst ? 80 : 20));

            voiceTreble.draw(context, staveTreble);
            voiceBass.draw(context, staveBass);

            // \u30bf\u30a4\u306e\u63cf\u753b\uff08\u5c0f\u7bc0\u5185\u5206\u5272\u30bf\u30a4\uff09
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

            // \u5404\u30e1\u30ed\u30c7\u30a3\u30ce\u30fc\u30c8\u306e\u7d76\u5bfe\u63cf\u753b\u5ea7\u6a19\uff08X\uff09\u3092\u4fdd\u5b58\u3059\u308b
            trebleNotes.forEach(sn => {
                if (sn.melodyIndex !== undefined) {
                    appState.staveNotePositions.push({
                        index: sn.melodyIndex,
                        x: sn.getAbsoluteX(),
                        tick: appState.melody[sn.melodyIndex].tick
                    });
                }
            });

            // \u30b3\u30fc\u30c9\u30d0\u30c3\u30b8\u306eX\u5ea7\u6a19\u3092\u5b9f\u969b\u306egetAbsoluteX()\u3067\u767b\u9332\u3059\u308b
            bassNotes.forEach(bn => {
                if (bn.chordData !== undefined) {
                    appState.chordPositions.push({
                        tick: bn.chordData.tick,
                        x: bn.getAbsoluteX(),
                        name: bn.chordData.detected_name || 'N.C.'
                    });
                }
            });
        } catch (e) {
            console.error("VexFlow \u63cf\u753b\u30a8\u30e9\u30fc (Bar " + bar + "):", e);
        }
    }

    // \u5c0f\u7bc0\u6307\u5411\u30bf\u30a4\uff08\u5c0f\u7bc0\u3092\u307e\u305f\u3050\u30bf\u30a4\uff09\u306f pendingTies \u306e\u30b7\u30b9\u30c6\u30e0\u3067\u6b21\u5c0f\u7bc0\u5148\u982d\u3067\u51e6\u7406\u3055\u308c\u308b\u305f\u3081\u3001\n    // \u5168\u5c0f\u7bc0\u63cf\u753b\u5f8c\u306b\u6b8b\u3063\u305f\u672a\u8868\u793a\u306e\u30bf\u30a4\u3092\u307e\u3068\u3081\u3066\u63cf\u753b\u3059\u308b\u3053\u3068\u306f\u3067\u304d\u306a\u3044\u305f\u3081\u7565\u3059\u3002
    // \uff08\u6700\u5f8c\u306e\u5c0f\u7bc0\u307e\u305f\u304e\u306e\u30bf\u30a4\u306f\u897f\u6d0b\u697d\u8b5c\u60e3\u6163\u4e0a\u3001\u660e\u793a\u3055\u308c\u306a\u3044\u3053\u3068\u3082\u591a\u3044\uff09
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
