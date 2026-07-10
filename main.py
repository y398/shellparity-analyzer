# -*- coding: utf-8 -*-
"""
Shell Parity Analyzer - メイン統合・エントリーポイント。
CLI解析モードおよびWebサーバーモードを提供する。
"""

import os
import sys
import json
import argparse
import tempfile
import traceback
from http.server import HTTPServer, BaseHTTPRequestHandler
import urllib.parse

# 自作モジュールのインポート
import midi_parser
import chord_detector
import degree_calculator

# インデックスファイルのデフォルトパス
INDEX_JSON_PATH = os.path.join(os.path.dirname(__file__), 'index.json')

def load_index_json():
    """index.json をロードする"""
    if not os.path.exists(INDEX_JSON_PATH):
        raise FileNotFoundError(f"index.json が見つかりません: {INDEX_JSON_PATH}")
    with open(INDEX_JSON_PATH, 'r', encoding='utf-8') as f:
        return json.load(f)

def analyze_midi_file(midi_path):
    """
    指定された任意のMIDIファイルを解析し、シェルパリティ分析データを生成する。
    """
    # 1. MIDIのパース
    raw_data = midi_parser.parse_midi(midi_path)
    ticks_per_beat = raw_data['ticks_per_beat']
    melody_events = raw_data['melody']
    chord_events = raw_data['chords']
    
    # 2. コード名の判定
    detected_chords = []
    for c in chord_events:
        c_info = chord_detector.detect_chord(c['notes'], c['bass'])
        # 検出された情報をマージ
        c_data = {
            'tick': c['tick'],
            'bar': c['bar'],
            'beat': c['beat'],
            'duration': c['duration'],
            'notes': c['notes'],
            'bass': c['bass'],
            'detected_name': c_info['name'],
            'root_val': c_info['root_val'],
            'bass_val': c_info['bass_val'],
            'is_slash': c_info['root_val'] != c_info['bass_val']
        }
        detected_chords.append(c_data)
        
    # コードの有効時間帯（タイムライン）を作成する
    # 各コードが次のコードが鳴るまで、または曲の終わりまで有効であるとする
    chord_timeline = []
    for i, c in enumerate(detected_chords):
        start = c['tick']
        # 次のコードの開始tick、なければ無限大
        end = detected_chords[i+1]['tick'] if i + 1 < len(detected_chords) else float('inf')
        chord_timeline.append((start, end, c))
        
    # 3. 各メロディ音に対するシェルパリティの計算
    analyzed_melody = []
    for m in melody_events:
        # このメロディ音が鳴っている時間帯のコードを検索する
        active_chord = None
        for start, end, c in chord_timeline:
            if m['tick'] >= start and m['tick'] < end:
                active_chord = c
                break
                
        if active_chord:
            # アクティブなコードがある場合、そのベース音とルート音を基準に度数を計算
            deg_info = degree_calculator.calculate_degree_info(
                m['note'],
                active_chord['bass'],
                active_chord['root_val'],
                is_slash=active_chord['is_slash']
            )
        else:
            # 該当するコードがない場合、Cメジャーのルート（C）を仮のベースとする
            deg_info = degree_calculator.calculate_degree_info(
                m['note'],
                60, # C4 (ベース)
                0,  # C (ルート)
                is_slash=False
            )
            
        # メロディイベントの辞書に情報をマージ
        m_data = {
            **m,
            'degree_text': deg_info['degree_text'],
            'parity': deg_info['parity'],
            'tension': deg_info['tension'],
            'color': deg_info['color']
        }
        analyzed_melody.append(m_data)
        
    # 4. 分析結果全体の辞書を作成する
    return {
        'file_name': os.path.basename(midi_path),
        'ticks_per_beat': ticks_per_beat,
        'start_tick': raw_data['start_tick'], # JS側で小節開始位置の計算に使用する
        'melody': analyzed_melody,
        'chords': detected_chords
    }

def generate_static_html(analysis_data, output_path):
    """
    解析データをHTMLテンプレートに埋め込んで静的HTMLファイルを書き出す。
    """
    template_path = os.path.join(os.path.dirname(__file__), 'web', 'template.html')
    if not os.path.exists(template_path):
        raise FileNotFoundError(f"HTMLテンプレートが見つかりません: {template_path}")
        
    with open(template_path, 'r', encoding='utf-8') as f:
        html_content = f.read()
        
    # JSONデータを埋め込む
    json_str = json.dumps(analysis_data, ensure_ascii=False, indent=2)
    html_content = html_content.replace(
        '<script id="analysis-data" type="application/json">\n        null\n    </script>',
        f'<script id="analysis-data" type="application/json">\n{json_str}\n</script>'
    )
    
    # style.css と app.js の内容をHTMLにインライン埋め込みするか、
    # または出力先ディレクトリの相対パスから参照できるようにする。
    # ここでは出力HTMLが web ディレクトリと同じ場所か、または相対参照できるように
    # そのまま出力する。もし別ディレクトリに出力される場合は、CSSとJSをコピーまたはインライン化するのが確実。
    # ユーザーが扱いやすいように、出力先と同じ場所に style.css と app.js を自動でコピーする。
    output_dir = os.path.dirname(output_path)
    if output_dir and not os.path.exists(output_dir):
        os.makedirs(output_dir)
        
    with open(output_path, 'w', encoding='utf-8') as f:
        f.write(html_content)
        
    # アセットのコピー
    web_dir = os.path.join(os.path.dirname(__file__), 'web')
    for asset in ['style.css', 'app.js']:
        src = os.path.join(web_dir, asset)
        dst = os.path.join(output_dir, asset)
        if os.path.exists(src) and src != dst:
            with open(src, 'r', encoding='utf-8') as sf, open(dst, 'w', encoding='utf-8') as df:
                df.write(sf.read())

# ==========================================================================
# HTTPサーバーリクエストハンドラの実装
# ==========================================================================

class AnalyzerHTTPRequestHandler(BaseHTTPRequestHandler):
    """
    分析Web UIを提供するローカルHTTPサーバーのハンドラ。
    """
    
    def log_message(self, format, *args):
        # ログ出力を少し静かにする
        pass

    def do_GET(self):
        # パスの解析
        parsed_url = urllib.parse.urlparse(self.path)
        path = parsed_url.path
        
        # ルートへのアクセス: 解析データが埋め込まれた index.html を動的に返す
        if path in ['', '/', '/index.html']:
            try:
                # デフォルトの test.mid を解析
                default_midi = os.path.join(os.path.dirname(__file__), 'midi', 'test.mid')
                analysis_data = analyze_midi_file(default_midi)
                
                template_path = os.path.join(os.path.dirname(__file__), 'web', 'template.html')
                with open(template_path, 'r', encoding='utf-8') as f:
                    html_content = f.read()
                    
                # JSONデータを埋め込む
                json_str = json.dumps(analysis_data, ensure_ascii=False, indent=2)
                html_content = html_content.replace(
                    '<script id="analysis-data" type="application/json">\n        null\n    </script>',
                    f'<script id="analysis-data" type="application/json">\n{json_str}\n</script>'
                )
                
                self.send_response(200)
                self.send_header('Content-Type', 'text/html; charset=utf-8')
                self.end_headers()
                self.wfile.write(html_content.encode('utf-8'))
            except Exception as e:
                self.send_error_response(500, f"HTML生成エラー: {e}")
                
        # アセットの配信
        elif path in ['/style.css', '/app.js']:
            asset_name = path[1:] # 先頭の '/' を除去
            asset_path = os.path.join(os.path.dirname(__file__), 'web', asset_name)
            
            if os.path.exists(asset_path):
                self.send_response(200)
                mime = 'text/css' if asset_name.endswith('.css') else 'application/javascript'
                self.send_header('Content-Type', f'{mime}; charset=utf-8')
                # 開発時のブラウザキャッシュによる古いJS/CSSの読み込みを防止するため、キャッシュを無効化する
                self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
                self.send_header('Pragma', 'no-cache')
                self.send_header('Expires', '0')
                self.end_headers()
                with open(asset_path, 'r', encoding='utf-8') as f:
                    self.wfile.write(f.read().encode('utf-8'))
            else:
                self.send_response(404)
                self.end_headers()
                
        # API: デフォルトデータのJSON返却
        elif path == '/api/analyze-default':
            try:
                default_midi = os.path.join(os.path.dirname(__file__), 'midi', 'test.mid')
                analysis_data = analyze_midi_file(default_midi)
                self.send_json_response(200, analysis_data)
            except Exception as e:
                self.send_error_response(500, str(e))
                
        else:
            self.send_response(404)
            self.end_headers()

    def do_POST(self):
        # API: アップロードされたMIDIファイルの解析
        if self.path == '/api/analyze':
            try:
                content_type = self.headers.get('Content-Type', '')
                if 'multipart/form-data' not in content_type:
                    self.send_error_response(400, "Content-Type must be multipart/form-data")
                    return
                    
                # 簡易的な multipart/form-data パース
                boundary = content_type.split("boundary=")[1].encode('utf-8')
                content_length = int(self.headers.get('Content-Length', 0))
                
                if content_length == 0:
                    self.send_error_response(400, "Empty content")
                    return
                    
                raw_body = self.rfile.read(content_length)
                
                # 境界線でボディを分割
                parts = raw_body.split(b'--' + boundary)
                midi_bytes = None
                
                for part in parts:
                    if b'filename="' in part:
                        # ヘッダーとボディを分離
                        header_end = part.find(b'\r\n\r\n')
                        if header_end != -1:
                            # データの抽出（末尾の\r\nを除去）
                            midi_bytes = part[header_end+4 : -2]
                            break
                            
                if not midi_bytes:
                    self.send_error_response(400, "No MIDI file found in request parts")
                    return
                    
                # 一時ファイルに保存して解析を実行
                with tempfile.NamedTemporaryFile(delete=False, suffix='.mid') as tmp:
                    tmp.write(midi_bytes)
                    tmp_path = tmp.name
                    
                try:
                    analysis_data = analyze_midi_file(tmp_path)
                    self.send_json_response(200, analysis_data)
                finally:
                    # 一時ファイルの削除
                    if os.path.exists(tmp_path):
                        os.remove(tmp_path)
                        
            except Exception as e:
                traceback.print_exc()
                self.send_error_response(500, f"解析中にエラーが発生しました: {e}")
        else:
            self.send_response(404)
            self.end_headers()

    def send_json_response(self, status, data):
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Access-Control-Allow-Origin', '*')
        self.end_headers()
        self.wfile.write(json.dumps(data, ensure_ascii=False).encode('utf-8'))

    def send_error_response(self, status, message):
        self.send_response(status)
        self.send_header('Content-Type', 'text/plain; charset=utf-8')
        self.end_headers()
        self.wfile.write(message.encode('utf-8'))

# ==========================================================================
# サーバー起動およびCLI引数処理
# ==========================================================================

def run_server(port=8080):
    server_address = ('', port)
    httpd = HTTPServer(server_address, AnalyzerHTTPRequestHandler)
    print(f"Shell Parity Analyzer サーバーを起動しました: http://localhost:{port}")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nサーバーを停止します。")
        httpd.server_close()

def main():
    parser = argparse.ArgumentParser(description='Shell Parity Analyzer - MIDI 解析・可視化ツール')
    parser.add_argument('midi_file', nargs='?', help='解析するMIDIファイルへのパス')
    parser.add_argument('--output', '-o', help='出力する静的HTMLのパス (例: dist/index.html)')
    parser.add_argument('--server', '-s', action='store_true', help='ローカルWebサーバーを起動する')
    parser.add_argument('--port', '-p', type=int, default=8080, help='サーバーのポート番号 (デフォルト: 8080)')
    
    args = parser.parse_args()
    
    # サーバーモード起動
    if args.server or (not args.midi_file and not args.output):
        run_server(args.port)
        return
        
    # CLIモード実行
    if not args.midi_file:
        print("エラー: 解析するMIDIファイルを指定してください。または --server を指定してください。")
        sys.exit(1)
        
    output_path = args.output
    if not output_path:
        # デフォルトの出力先: dist/<midi_name>.html
        midi_name = os.path.splitext(os.path.basename(args.midi_file))[0]
        output_path = os.path.join(os.path.dirname(__file__), 'dist', f'{midi_name}.html')
        
    print(f"MIDIファイルを解析中: {args.midi_file}")
    try:
        # index.jsonのロードテスト
        load_index_json()
        
        analysis_data = analyze_midi_file(args.midi_file)
        generate_static_html(analysis_data, output_path)
        print(f"解析成功！結果を出力しました: {output_path}")
    except Exception as e:
        print(f"エラー: 解析に失敗しました: {e}", file=sys.stderr)
        traceback.print_exc()
        sys.exit(1)

if __name__ == '__main__':
    main()
