# -*- coding: utf-8 -*-
"""
コード検出モジュール。
MIDIから抽出された和音ノートの集合から、index.json のコードタイプに基づいて、
ルート音、コード名、およびベース音を考慮したオンベース表記（例: C/E）を検出する。
"""

import json
import os

# サフィックスごとの相対音程パターン定義（C=0を基準とした半音数）
SUFFIX_PATTERNS = {
    '': {0, 4, 7},
    '5': {0, 7},
    '6': {0, 4, 7, 9},
    '69': {0, 4, 7, 9, 2},
    '7': {0, 4, 7, 10},
    '7(#11,13)': {0, 4, 7, 10, 6, 9},
    '7(#9)': {0, 4, 7, 10, 3},
    '7(#9,13)': {0, 4, 7, 10, 3, 9},
    '7(#9,b13)': {0, 4, 7, 10, 3, 8},
    '7(13)': {0, 4, 7, 10, 9},
    '7(9)': {0, 4, 7, 10, 2},
    '7(9,#11)': {0, 4, 7, 10, 2, 6},
    '7(9,#11,13)': {0, 4, 7, 10, 2, 6, 9},
    '7(9,13)': {0, 4, 7, 10, 2, 9},
    '7(b13)': {0, 4, 7, 10, 8},
    '7(b9)': {0, 4, 7, 10, 1},
    '7(b9,#11)': {0, 4, 7, 10, 1, 6},
    '7(b9,13)': {0, 4, 7, 10, 1, 9},
    '7(b9,b13)': {0, 4, 7, 10, 1, 8},
    '7-5': {0, 4, 6, 10},
    '7sus4': {0, 5, 7, 10},
    'M7': {0, 4, 7, 11},
    'M7(13)': {0, 4, 7, 11, 9},
    'M7(9)': {0, 4, 7, 11, 2},
    'M7(9,13)': {0, 4, 7, 11, 2, 9},
    'M7-5': {0, 4, 6, 11},
    'add9': {0, 4, 7, 2},
    'aug': {0, 4, 8},
    'aug7': {0, 4, 8, 10},
    'aug7(9)': {0, 4, 8, 10, 2},
    'augM7': {0, 4, 8, 11},
    'dim': {0, 3, 6},
    'dim7': {0, 3, 6, 9},
    'm': {0, 3, 7},
    'm6': {0, 3, 7, 9},
    'm69': {0, 3, 7, 9, 2},
    'm7': {0, 3, 7, 10},
    'm7(11)': {0, 3, 7, 10, 5},
    'm7(13)': {0, 3, 7, 10, 9},
    'm7(9)': {0, 3, 7, 10, 2},
    'm7(9,11)': {0, 3, 7, 10, 2, 5},
    'm7(9,13)': {0, 3, 7, 10, 2, 9},
    'm7-5': {0, 3, 6, 10},
    'mM7': {0, 3, 7, 11},
    'mM7(13)': {0, 3, 7, 11, 9},
    'mM7(9)': {0, 3, 7, 11, 2},
    'madd9': {0, 3, 7, 2},
    'sus4': {0, 5, 7}
}

PITCH_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']

def detect_chord(notes, bass_note):
    """
    ノート番号のリストとベース音から、最も適合するコードを検出する。
    
    Args:
        notes (list of int): 和音のMIDIノート番号リスト。
        bass_note (int): ベース音のMIDIノート番号。
        
    Returns:
        dict: {
            'root': str,      # コードのルート音名 (例: "C")
            'suffix': str,    # コードタイプ (例: "M7")
            'bass': str,      # ベース音名 (例: "E")
            'name': str,      # フルコード名 (例: "C/E", "FM7")
            'root_val': int,  # ルート音の半音数 (0〜11, C=0)
            'bass_val': int   # ベース音の半音数 (0〜11, C=0)
        }
    """
    if not notes:
        return {'root': 'N.C.', 'suffix': '', 'bass': 'N.C.', 'name': 'N.C.', 'root_val': -1, 'bass_val': -1}
        
    # ピッチを12音に正規化して重複排除
    pitch_set = {n % 12 for n in notes}
    bass_val = bass_note % 12
    bass_name = PITCH_NAMES[bass_val]
    
    best_match = None
    best_score = -1 # 一致度合いのスコア
    
    # 12個のルートすべてについて、一致するコードタイプがあるか確認
    for r in range(12):
        root_name = PITCH_NAMES[r]
        for suffix, pattern in SUFFIX_PATTERNS.items():
            # ルート r に基づくコードの絶対ピッチセットを生成
            chord_set = {(r + p) % 12 for p in pattern}
            
            # 入力されたピッチセットとコード定義ピッチセットの交差（一致度）
            intersection = pitch_set.intersection(chord_set)
            
            # 完全一致（すべての音が完全に一致）
            if pitch_set == chord_set:
                # ベース音がコード構成音に含まれていることを優先
                score = 100
                # さらに、ベース音がコードのルートまたは重要な展開形であるか
                if r == bass_val:
                    score += 10 # ルートがベースなら優先
                elif (bass_val - r) % 12 in {3, 4, 7}: # 3rd, 5thがベース
                    score += 5
                
                # サフィックスがシンプルなものを若干優先（ID若い順）
                score -= len(suffix) * 0.1
                
                if score > best_score:
                    best_score = score
                    best_match = (root_name, suffix, r)
            
            # 部分一致（完全一致がない場合のフォールバック）
            elif not best_match:
                # 入力された音がコードの構成音に含まれる割合
                score = len(intersection) / len(pitch_set.union(chord_set))
                if score > best_score and score > 0.5:
                    best_score = score
                    best_match = (root_name, suffix, r)
                    
    if best_match:
        root_name, suffix, r_val = best_match
        
        # 分数コードの判定
        # ルートとベースが異なる場合は分数コード表記にする
        if r_val != bass_val:
            full_name = f"{root_name}{suffix}/{bass_name}"
        else:
            full_name = f"{root_name}{suffix}"
            
        return {
            'root': root_name,
            'suffix': suffix,
            'bass': bass_name,
            'name': full_name,
            'root_val': r_val,
            'bass_val': bass_val
        }
    else:
        # 検出できなかった場合は、ベース音単音のコード（ベースルート）として扱う
        return {
            'root': bass_name,
            'suffix': '',
            'bass': bass_name,
            'name': bass_name,
            'root_val': bass_val,
            'bass_val': bass_val
        }

if __name__ == '__main__':
    # 簡易テスト
    # F2-F3-A3-C4-E4 -> FM7
    c1 = detect_chord([41, 53, 57, 60, 64], 41)
    print("Chord 1:", c1)
    
    # E2-E3-G3-B3-D4 -> Em7
    c2 = detect_chord([40, 52, 55, 59, 62], 40)
    print("Chord 2:", c2)
    
    # E2-C3-E3-G3-C4 -> C/E
    c3 = detect_chord([40, 48, 52, 55, 60], 40)
    print("Chord 3:", c3)
