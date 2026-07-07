# -*- coding: utf-8 -*-
"""
MIDIファイルの解析モジュール。
メロディトラック（Track 2）とコードトラック（Track 3）からノートイベントを抽出し、
小節（Bar）と拍（Beat）の時間軸にマッピングする。
"""

import mido
import os

def parse_midi(midi_path):
    """
    MIDIファイルを解析し、メロディイベントとコードイベントを返す。
    
    Args:
        midi_path (str): MIDIファイルへのパス。
        
    Returns:
        dict: {
            'ticks_per_beat': int,
            'melody': list of dict,
            'chords': list of dict
        }
    """
    if not os.path.exists(midi_path):
        raise FileNotFoundError(f"MIDI file not found: {midi_path}")
        
    mid = mido.MidiFile(midi_path)
    ticks_per_beat = mid.ticks_per_beat
    
    # テンポと拍子記号の変更履歴を取得
    tempo_changes = [] # list of (tick, tempo)
    time_signatures = [] # list of (tick, numerator, denominator)
    start_tick = 0
    
    # トラック0のメタメッセージを解析
    abs_time = 0
    for msg in mid.tracks[0]:
        abs_time += msg.time
        if msg.type == 'set_tempo':
            tempo_changes.append((abs_time, msg.tempo))
        elif msg.type == 'time_signature':
            time_signatures.append((abs_time, msg.numerator, msg.denominator))
        elif msg.type == 'marker' and msg.text == 'Start':
            start_tick = abs_time
            
    # デフォルト値の設定
    if not time_signatures:
        time_signatures.append((0, 4, 4))
    if not tempo_changes:
        tempo_changes.append((0, 500000)) # 120 BPM
        
    # タイムシグネチャーのリストをソート
    time_signatures.sort(key=lambda x: x[0])
    
    def tick_to_bar_beat(tick):
        """
        絶対時間（ticks）を小節（Bar）と拍（Beat）に変換する。
        Startマーカー（start_tick）の位置を小節1の1拍目（1.0）とする。
        """
        rel_tick = tick - start_tick
        if rel_tick < 0:
            # Start以前のイベントは負の小節として扱うか、とりあえず0以下にする
            return 0, 1.0
            
        # タイムシグネチャーの変更点に基づいて累積小節を計算
        current_tick = 0
        current_bar = 1
        current_sig = time_signatures[0] # (tick, num, den)
        
        for next_sig in time_signatures[1:]:
            next_tick = next_sig[0] - start_tick
            if next_tick <= 0:
                current_sig = next_sig
                continue
                
            if rel_tick < next_tick:
                break
                
            # 現在の拍子での1小節の長さ（ticks）
            # 4分音符 = ticks_per_beat
            # 拍子の分母が den, 分子が num
            # 1小節のticks数 = ticks_per_beat * 4 / den * num
            bar_len = int(ticks_per_beat * 4 / current_sig[2] * current_sig[1])
            duration = next_tick - current_tick
            bars = duration / bar_len
            current_bar += bars
            current_tick = next_tick
            current_sig = next_sig
            
        # 残りのticksから小節と拍を計算
        bar_len = int(ticks_per_beat * 4 / current_sig[2] * current_sig[1])
        rem_ticks = rel_tick - current_tick
        
        bar_offset = rem_ticks // bar_len
        bar = int(current_bar + bar_offset)
        
        in_bar_ticks = rem_ticks % bar_len
        # 1拍あたりのticks（拍子の分母音符基準）
        # 4/4拍子なら4分音符=ticks_per_beat
        # 3/8拍子なら8分音符=ticks_per_beat / 2
        beat_len = ticks_per_beat * 4 / current_sig[2]
        beat = 1.0 + (in_bar_ticks / beat_len)
        
        return bar, round(beat, 3)

    # メロディトラック (Track 2) の解析
    melody_events = []
    if len(mid.tracks) > 2:
        melody_track = mid.tracks[2]
        abs_time = 0
        active_notes = {} # note -> (start_tick, velocity)
        
        for msg in melody_track:
            abs_time += msg.time
            if msg.type == 'note_on' and msg.velocity > 0:
                active_notes[msg.note] = (abs_time, msg.velocity)
            elif msg.type == 'note_off' or (msg.type == 'note_on' and msg.velocity == 0):
                if msg.note in active_notes:
                    s_tick, vel = active_notes.pop(msg.note)
                    duration = abs_time - s_tick
                    bar, beat = tick_to_bar_beat(s_tick)
                    # Start以降のイベントのみ採用
                    if s_tick >= start_tick:
                        melody_events.append({
                            'note': msg.note,
                            'velocity': vel,
                            'tick': s_tick,
                            'duration': duration,
                            'bar': bar,
                            'beat': beat
                        })

    # コードトラック (Track 3) の解析
    chord_events = []
    if len(mid.tracks) > 3:
        chord_track = mid.tracks[3]
        abs_time = 0
        active_chords = {} # note -> (start_tick, velocity)
        temp_notes = []
        
        # 音符のオンオフを追跡
        for msg in chord_track:
            abs_time += msg.time
            if msg.type == 'note_on' and msg.velocity > 0:
                active_chords[msg.note] = (abs_time, msg.velocity)
            elif msg.type == 'note_off' or (msg.type == 'note_on' and msg.velocity == 0):
                if msg.note in active_chords:
                    s_tick, vel = active_chords.pop(msg.note)
                    duration = abs_time - s_tick
                    if s_tick >= start_tick:
                        temp_notes.append({
                            'note': msg.note,
                            'velocity': vel,
                            'tick': s_tick,
                            'duration': duration
                        })
                        
        # 同一開始時間のノートをグループ化して和音にする
        chord_groups = {}
        for n in temp_notes:
            t = n['tick']
            if t not in chord_groups:
                chord_groups[t] = []
            chord_groups[t].append(n)
            
        for t, notes in chord_groups.items():
            bar, beat = tick_to_bar_beat(t)
            # ノート番号順にソート（最も低い音がベース音）
            notes.sort(key=lambda x: x['note'])
            notes_list = [n['note'] for n in notes]
            duration = max(n['duration'] for n in notes)
            
            chord_events.append({
                'tick': t,
                'bar': bar,
                'beat': beat,
                'duration': duration,
                'notes': notes_list, # すべての構成音
                'bass': notes_list[0] # 最低音＝ベース音
            })
            
    # 時間順にソート
    melody_events.sort(key=lambda x: x['tick'])
    chord_events.sort(key=lambda x: x['tick'])
    
    # テンポ（BPM）の計算。テンポ変更イベントが存在する場合は最初の値を採用する
    initial_bpm = 120
    if tempo_changes:
        initial_bpm = int(round(mido.tempo2bpm(tempo_changes[0][1])))
        
    return {
        'ticks_per_beat': ticks_per_beat,
        'tempo': initial_bpm,
        'start_tick': start_tick, # Startマーカーの絶対tick値（JS側で小節後半計算に使用）
        'melody': melody_events,
        'chords': chord_events
    }

if __name__ == '__main__':
    # 簡易テスト用
    res = parse_midi(r"c:\Users\splat\my_develop\shellparity-analyzer\shellparity-analyzer\midi\test.mid")
    print(f"Parsed {len(res['melody'])} melody notes and {len(res['chords'])} chords.")
    if res['chords']:
        print("First chord:", res['chords'][0])
