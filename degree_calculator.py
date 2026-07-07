# -*- coding: utf-8 -*-
"""
度数・パリティ・シェル傾性計算モジュール。
メロディ音、ベース音、コードルート音から、シェル度数、パリティ、
および緊張度（シェル傾性）を計算する。
"""

# 詳細度数のマッピング (半音数 -> 表記)
DETAIL_DEGREES = {
    0: 'Rt',
    1: 'b2',
    2: '2',
    3: 'b3',
    4: '3',
    5: '4',
    6: 'b5',
    7: '5',
    8: 'b6',
    9: '6',
    10: 'b7',
    11: '7'
}

# 簡易度数のマッピング (半音数 -> 表記)
SIMPLE_DEGREES = {
    0: 'Rt',
    1: '2',
    2: '2',
    3: '3',
    4: '3',
    5: '4',
    6: '5',
    7: '5',
    8: '6',
    9: '6',
    10: '7',
    11: '7'
}

# パリティ判定 (半音数 -> 'o' または 'e')
# 奇数シェル (Rt, 3rd, 5th, 7th) -> 'o' (odd / 奇数)
# 偶数シェル (2nd, 4th, 6th) -> 'e' (even / 偶数)
PARITY_MAP = {
    0: 'o',  # Rt
    1: 'e',  # b2
    2: 'e',  # 2
    3: 'o',  # b3
    4: 'o',  # 3
    5: 'e',  # 4
    6: 'o',  # b5
    7: 'o',  # 5
    8: 'e',  # b6
    9: 'e',  # 6
    10: 'o', # b7
    11: 'o'  # 7
}

# シェル傾性 (緊張度) マッピング (半音数 -> 緊張度 0〜3)
# 0: 安定 (奇数シェル)
# 1: 弱緊張 (M2, M6)
# 2: 中緊張 (P4, m6)
# 3: 強緊張 (m2 / b2)
TENSION_MAP = {
    0: 0, # Rt (安定)
    1: 3, # b2 (強緊張)
    2: 1, # 2 (弱緊張)
    3: 0, # b3 (安定)
    4: 0, # 3 (安定)
    5: 2, # 4 (中緊張)
    6: 0, # b5 (安定/奇数扱い)
    7: 0, # 5 (安定)
    8: 2, # b6 (中緊張)
    9: 1, # 6 (弱緊張)
    10: 0, # b7 (安定)
    11: 0  # 7 (安定)
}

def calculate_degree_info(melody_note, bass_note, root_val, is_slash=False):
    """
    メロディ音、ベース音、コードルートからシェルパリティ情報を計算する。
    
    Args:
        melody_note (int): メロディ音のMIDIノート番号。
        bass_note (int): ベース音のMIDIノート番号。
        root_val (int): コードルート音の半音数 (0〜11, C=0)。
        is_slash (bool): 分数コード（スラッシュコード）かどうか。
        
    Returns:
        dict: {
            'degree_text': str, # 楽譜に表示する度数テキスト (例: "6", "7/5")
            'parity': str,       # パリティ ('o' または 'e')
            'tension': int,      # 緊張度 (0〜3)
            'color': str         # 描画用の色名 ('green' または 'orange')
        }
    """
    m_val = melody_note % 12
    b_val = bass_note % 12
    
    # ベースに対する半音差
    diff_bass = (m_val - b_val) % 12
    
    # ルートに対する半音差
    diff_root = (m_val - root_val) % 12
    
    # パリティと緊張度はベースに対する関係を基準とする
    parity = PARITY_MAP[diff_bass]
    tension = TENSION_MAP[diff_bass]
    color = 'orange' if parity == 'e' else 'green'
    
    # 度数テキストの生成（DETAIL_DEGREESに切り替え、減5度・短3度等を区別する）
    if is_slash:
        # 分数コードの場合：「コードルート対メロディの詳細度数 / ベース対メロディの詳細度数」
        root_deg = DETAIL_DEGREES[diff_root]
        bass_deg = DETAIL_DEGREES[diff_bass]
        degree_text = f"{root_deg}/{bass_deg}"
    else:
        # 通常コードの場合：「ベース（＝ルート）対メロディの詳細度数」
        degree_text = DETAIL_DEGREES[diff_bass]
        
    return {
        'degree_text': degree_text,
        'parity': parity,
        'tension': tension,
        'color': color
    }

if __name__ == '__main__':
    # 簡易テスト
    # F(IV)コードにおけるD4(レ) -> 6度, even, 緊張度1
    print("F on D:", calculate_degree_info(62, 41, 5, is_slash=False))
    
    # F(IV)コードにおけるC4(ド) -> 5度, odd, 緊張度0
    print("F on C:", calculate_degree_info(60, 41, 5, is_slash=False))
    
    # C/E(I/III)コードにおけるB3(シ) -> 7/5, odd (Eに対して5度だから), 緊張度0
    print("C/E on B:", calculate_degree_info(59, 40, 0, is_slash=True))
    
    # C/E(I/III)コードにおけるC4(ド) -> Rt/6, even (Eに対してb6度だから), 緊張度2
    print("C/E on C:", calculate_degree_info(60, 40, 0, is_slash=True))
