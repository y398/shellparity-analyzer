# -*- coding: utf-8 -*-
"""
Shell Parity Analyzer の単体テスト・検証スクリプト。
"""

import unittest
import os

import midi_parser
import chord_detector
import degree_calculator
import main

class TestShellParityAnalyzer(unittest.TestCase):

    def setUp(self):
        self.midi_path = os.path.join(os.path.dirname(__file__), 'midi', 'test.mid')
        self.assertTrue(os.path.exists(self.midi_path), f"テスト用のMIDIファイルが見つかりません: {self.midi_path}")

    def test_midi_parser(self):
        """MIDIパーサーがメロディとコードのノートを正しく抽出できるかテスト"""
        res = midi_parser.parse_midi(self.midi_path)
        self.assertEqual(res['ticks_per_beat'], 480)
        self.assertGreater(len(res['melody']), 0)
        self.assertGreater(len(res['chords']), 0)
        
        # 最初のコードのベース音確認
        first_chord = res['chords'][0]
        self.assertEqual(first_chord['bass'], 41) # F2
        self.assertEqual(first_chord['bar'], 2)
        self.assertAlmostEqual(first_chord['beat'], 1.0)

    def test_chord_detector(self):
        """コード検出ロジックが正しく機能するかテスト"""
        # FM7: F2, F3, A3, C4, E4 (bass=F2)
        c1 = chord_detector.detect_chord([41, 53, 57, 60, 64], 41)
        self.assertEqual(c1['name'], 'FM7')
        self.assertEqual(c1['root'], 'F')
        self.assertEqual(c1['bass'], 'F')
        self.assertEqual(c1['root_val'], 5)
        
        # C/E: E2, C3, E3, G3, C4 (bass=E2)
        c2 = chord_detector.detect_chord([40, 48, 52, 55, 60], 40)
        self.assertEqual(c2['name'], 'C/E')
        self.assertEqual(c2['root'], 'C')
        self.assertEqual(c2['bass'], 'E')
        self.assertEqual(c2['root_val'], 0)
        self.assertEqual(c2['bass_val'], 4)

    def test_degree_calculator(self):
        """度数・パリティ・緊張度計算が理論通りに行われるかテスト"""
        # 1. 通常コード: F(IV)におけるD4(レ) -> 6度, even, 緊張度1 (微弱)
        res1 = degree_calculator.calculate_degree_info(62, 41, 5, is_slash=False)
        self.assertEqual(res1['degree_text'], '6')
        self.assertEqual(res1['parity'], 'e')
        self.assertEqual(res1['tension'], 1)
        self.assertEqual(res1['color'], 'orange')
        
        # 2. 通常コード: F(IV)におけるC4(ド) -> 5度, odd, 緊張度0 (安定)
        res2 = degree_calculator.calculate_degree_info(60, 41, 5, is_slash=False)
        self.assertEqual(res2['degree_text'], '5')
        self.assertEqual(res2['parity'], 'o')
        self.assertEqual(res2['tension'], 0)
        self.assertEqual(res2['color'], 'green')
        
        # 3. 分数コード: C/E(I/III)におけるB3(シ) -> 7/5, odd, 緊張度0 (Eに対し完全5度=安定)
        res3 = degree_calculator.calculate_degree_info(59, 40, 0, is_slash=True)
        self.assertEqual(res3['degree_text'], '7/5')
        self.assertEqual(res3['parity'], 'o')
        self.assertEqual(res3['tension'], 0)
        
        # 4. 分数コード: C/E(I/III)におけるC4(ド) -> Rt/b6, even, 緊張度2 (Eに対し短6度=中緊張)
        # DETAIL_DEGREESを使用するため短6度は 'b6' と表記される
        res4 = degree_calculator.calculate_degree_info(60, 40, 0, is_slash=True)
        self.assertEqual(res4['degree_text'], 'Rt/b6')
        self.assertEqual(res4['parity'], 'e')
        self.assertEqual(res4['tension'], 2)

    def test_full_pipeline(self):
        """全体の統合解析処理が正しく走り、JSONデータが出力できるかテスト"""
        data = main.analyze_midi_file(self.midi_path)
        self.assertEqual(data['file_name'], 'test.mid')
        self.assertIn('melody', data)
        self.assertIn('chords', data)
        
        # 最初のメロディノートが度数情報を持っていることを確認
        first_m = data['melody'][0]
        self.assertIn('degree_text', first_m)
        self.assertIn('parity', first_m)
        self.assertIn('tension', first_m)

if __name__ == '__main__':
    unittest.main()
