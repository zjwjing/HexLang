"""
Hex64 Python HTTP API 服务

提供 RESTful API 接口，方便外部系统调用 Hex64 转码功能

启动方式：
  python examples/api_server.py

API 端点：
  POST /api/hex64/encode     - 单次转码
  POST /api/hex64/batch      - 批量转码
  POST /api/hex64/operate    - 易经运算
  POST /api/hex64/compile    - 多语言编译
  GET  /api/hex64/hexagram/:index - 查询指定卦象
  GET  /api/hex64/hexagrams  - 获取所有64卦
  GET  /api/hex64/schema     - 获取工具 Schema
  GET  /health               - 健康检查
"""

import json
import sys
import os
from http.server import HTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

# 添加项目根目录到路径
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from src.core.encoder import Hex64Encoder

# 全局编码器实例
encoder = Hex64Encoder()

# 语义缓存 (fingerprint → {input, interpretation, ts})
_semantic_cache = {}

def semantic_fingerprint(input_str):
    """计算语义指纹: bin|yaoWeights"""
    result = encoder.encode(input_str)
    idx = result['index']
    yao = HEXAGRAMS[idx].get('yao_weights', [])
    return f"{result['binary']}|{yao}"

# 加载64卦数据
import json as json_module
data_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'data', 'hex64_engineering.json')
with open(data_path, 'r', encoding='utf-8') as f:
    hex_data = json_module.load(f)
    HEXAGRAMS = hex_data['hexagrams']
    TAG_TO_OP = hex_data.get('tagToOp', {})


class Hex64APIHandler(BaseHTTPRequestHandler):
    """Hex64 API 请求处理器"""
    
    def log_message(self, format, *args):
        """自定义日志格式"""
        print(f"[{self.log_date_time_string()}] {format % args}")
    
    def send_json(self, status_code, data):
        """发送 JSON 响应"""
        self.send_response(status_code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.end_headers()
        self.wfile.write(json.dumps(data, ensure_ascii=False, indent=2).encode('utf-8'))
    
    def parse_body(self):
        """解析请求体"""
        content_length = int(self.headers.get('Content-Length', 0))
        if content_length == 0:
            return {}
        if content_length > 1048576:
            raise ValueError('请求体超过 1MB 限制')
        body = self.rfile.read(content_length)
        return json.loads(body.decode('utf-8'))
    
    def do_OPTIONS(self):
        """处理 CORS 预检请求"""
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.end_headers()
    
    def do_GET(self):
        """处理 GET 请求"""
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)
        
        if path == '/health':
            self.handle_health()
        elif path == '/api/hex64/hexagrams':
            self.handle_get_hexagrams()
        elif path.startswith('/api/hex64/hexagram/'):
            index = path.split('/')[-1]
            self.handle_get_hexagram(index)
        elif path == '/api/hex64/schema':
            self.handle_schema()
        elif path == '/api/semantic/lookup':
            self.handle_semantic_lookup(query)
        elif path == '/api/semantic/entries':
            self.handle_semantic_entries()
        elif path == '/api/semantic/stats':
            self.handle_semantic_stats()
        else:
            self.send_json(404, {'success': False, 'error': '接口不存在'})
    
    def do_POST(self):
        """处理 POST 请求"""
        parsed = urlparse(self.path)
        path = parsed.path
        
        if path == '/api/hex64/encode':
            self.handle_encode()
        elif path == '/api/hex64/batch':
            self.handle_batch()
        elif path == '/api/hex64/operate':
            self.handle_operate()
        elif path == '/api/hex64/compile':
            self.handle_compile()
        elif path == '/api/semantic/store':
            self.handle_semantic_store()
        elif path == '/api/semantic/lookup':
            self.handle_semantic_lookup({})
        else:
            self.send_json(404, {'success': False, 'error': '接口不存在'})
    
    def do_DELETE(self):
        """处理 DELETE 请求"""
        parsed = urlparse(self.path)
        path = parsed.path
        
        if path.startswith('/api/semantic/entries/'):
            fp = path.split('/')[-1]
            self.handle_semantic_delete(fp)
        else:
            self.send_json(404, {'success': False, 'error': '接口不存在'})
    
    def handle_health(self):
        """健康检查"""
        self.send_json(200, {
            'status': 'ok',
            'version': '1.2.0',
            'hexagrams': len(HEXAGRAMS),
            'tagToOp': len(TAG_TO_OP)
        })
    
    def handle_encode(self):
        """单次转码"""
        try:
            data = self.parse_body()
            input_str = data.get('input', '')
            include_features = data.get('include_features', True)
            include_compiled = data.get('include_compiled', False)
            
            if not input_str or not isinstance(input_str, str):
                return self.send_json(400, {
                    'success': False,
                    'error': '输入必须是非空字符串'
                })
            
            result = encoder.encode(input_str)
            
            response = {
                'success': True,
                'input': input_str,
                'hexagram': {
                    'index': result['index'],
                    'name': result['hex_name'],
                    'pinyin': result['pinyin'],
                    'english': result.get('english', ''),
                    'category': result['category'],
                    'tags': result['tags'],
                    'weight': result['weight'],
                    'binary': result['binary']
                },
                'pseudoCode': result.get('pseudo_code', '')
            }
            
            if include_features:
                response['features'] = {
                    'vector': result['feature_vector'],
                    'controlSignal': result['control_signal']
                }
            
            self.send_json(200, response)
        except Exception as e:
            self.send_json(500, {'success': False, 'error': str(e)})
    
    def handle_batch(self):
        """批量转码"""
        try:
            data = self.parse_body()
            inputs = data.get('inputs', [])
            
            if not isinstance(inputs, list) or len(inputs) == 0:
                return self.send_json(400, {
                    'success': False,
                    'error': 'inputs 必须是非空数组'
                })
            
            results = []
            for input_str in inputs:
                try:
                    result = encoder.encode(input_str)
                    results.append({
                        'input': input_str,
                        'success': True,
                        'hex_name': result['hex_name'],
                        'binary': result['binary'],
                        'tags': result['tags']
                    })
                except Exception as e:
                    results.append({
                        'input': input_str,
                        'success': False,
                        'error': str(e)
                    })
            
            self.send_json(200, {
                'success': True,
                'count': len(results),
                'results': results
            })
        except Exception as e:
            self.send_json(500, {'success': False, 'error': str(e)})
    
    def handle_operate(self):
        """易经运算"""
        try:
            data = self.parse_body()
            op = data.get('op', '')
            input_str = data.get('input', '')
            second = data.get('second')
            
            valid_ops = ['cuo', 'zong', 'bian', 'AND', 'OR', 'XOR', 'hu']
            if op not in valid_ops:
                return self.send_json(400, {
                    'success': False,
                    'error': f'不支持的运算: {op}，支持的运算: {", ".join(valid_ops)}'
                })
            
            if not input_str or not isinstance(input_str, str):
                return self.send_json(400, {
                    'success': False,
                    'error': 'input 必须是非空字符串'
                })
            
            # 实现运算逻辑
            input_result = encoder.encode(input_str)
            input_bin = input_result['binary']
            
            if op == 'cuo':
                result_bin = ''.join('1' if b == '0' else '0' for b in input_bin)
                detail = '每位取反'
            elif op == 'zong':
                result_bin = input_bin[::-1]
                detail = '爻序反转'
            elif op == 'bian':
                if second:
                    second_result = encoder.encode(second)
                    result_bin = ''.join(str(int(a) ^ int(b)) for a, b in zip(input_bin, second_result['binary']))
                    detail = f'与「{second_result["hex_name"]}」按位异或'
                else:
                    result_bin = ''.join('1' if b == '0' else '0' for b in input_bin)
                    detail = '每位取反（无第二输入）'
            elif op in ['AND', 'OR', 'XOR']:
                if not second:
                    return self.send_json(400, {
                        'success': False,
                        'error': f'{op} 运算需要 second 参数'
                    })
                second_result = encoder.encode(second)
                if op == 'AND':
                    result_bin = ''.join(str(int(a) & int(b)) for a, b in zip(input_bin, second_result['binary']))
                    detail = f'与「{second_result["hex_name"]}」按位与'
                elif op == 'OR':
                    result_bin = ''.join(str(int(a) | int(b)) for a, b in zip(input_bin, second_result['binary']))
                    detail = f'与「{second_result["hex_name"]}」按位或'
                else:
                    result_bin = ''.join(str(int(a) ^ int(b)) for a, b in zip(input_bin, second_result['binary']))
                    detail = f'与「{second_result["hex_name"]}」按位异或'
            elif op == 'hu':
                bits = [int(b) for b in input_bin]
                result_bin = ''.join(str(bits[i]) for i in [1, 2, 3, 2, 3, 4])
                detail = '取二三四五爻，二三四为下卦、三四五为上卦'
            
            # 查找结果卦象
            result_hex = None
            for h in HEXAGRAMS:
                if h['bin'] == result_bin:
                    result_hex = h
                    break
            
            self.send_json(200, {
                'success': True,
                'operation': op,
                'input': {
                    'name': input_result['hex_name'],
                    'binary': input_bin
                },
                'result': {
                    'name': result_hex['name'] if result_hex else '自定义',
                    'binary': result_bin
                },
                'detail': detail
            })
        except Exception as e:
            self.send_json(500, {'success': False, 'error': str(e)})
    
    def handle_compile(self):
        """多语言编译"""
        try:
            data = self.parse_body()
            input_str = data.get('input', '')
            languages = data.get('languages', ['js', 'py', 'rs', 'go'])
            
            if not input_str or not isinstance(input_str, str):
                return self.send_json(400, {
                    'success': False,
                    'error': 'input 必须是非空字符串'
                })
            
            result = encoder.encode(input_str)
            tags = result['tags']
            ops = list(set(TAG_TO_OP.get(t, t.upper()) for t in tags))
            
            compiled = {}
            if 'js' in languages:
                compiled['js'] = f"// HexLang → JS · {result['hex_name']} ({result['binary']})\n" + \
                    '\n'.join(f"  {op.lower()}('{result['hex_name']}');" for op in ops)
            if 'py' in languages:
                compiled['py'] = f"# HexLang → PY · {result['hex_name']} ({result['binary']})\n" + \
                    '\n'.join(f"  {op.lower()}('{result['hex_name']}')" for op in ops)
            if 'rs' in languages:
                compiled['rs'] = f"// HexLang → RS · {result['hex_name']} ({result['binary']})\n" + \
                    '\n'.join(f"  system::{op.lower()}(\"{result['hex_name']}\");" for op in ops)
            if 'go' in languages:
                compiled['go'] = f"// HexLang → GO · {result['hex_name']} ({result['binary']})\n" + \
                    '\n'.join(f"  system.{op.capitalize()}(\"{result['hex_name']}\")" for op in ops)
            
            self.send_json(200, {
                'success': True,
                'input': input_str,
                'hexagram': {
                    'name': result['hex_name'],
                    'binary': result['binary']
                },
                'compiled': compiled
            })
        except Exception as e:
            self.send_json(500, {'success': False, 'error': str(e)})
    
    def handle_get_hexagram(self, index):
        """查询指定卦象"""
        try:
            idx = int(index)
            if idx < 0 or idx >= len(HEXAGRAMS):
                return self.send_json(400, {
                    'success': False,
                    'error': '索引必须是 0-63 之间的整数'
                })
            
            hexagram = HEXAGRAMS[idx]
            self.send_json(200, {
                'success': True,
                'hexagram': {
                    'index': idx,
                    'bin': hexagram['bin'],
                    'name': hexagram['name'],
                    'pinyin': hexagram['pinyin'],
                    'en': hexagram.get('en', ''),
                    'category': hexagram['category'],
                    'tags': hexagram['tags'],
                    'weight': hexagram['weight'],
                    'hex_font': hexagram.get('hex_font', ''),
                    'yao_weights': hexagram.get('yao_weights', [])
                }
            })
        except ValueError:
            self.send_json(400, {
                'success': False,
                'error': '索引必须是整数'
            })
    
    def handle_get_hexagrams(self):
        """获取所有64卦"""
        hexagrams = []
        for i, h in enumerate(HEXAGRAMS):
            hexagrams.append({
                'index': i,
                'bin': h['bin'],
                'name': h['name'],
                'pinyin': h['pinyin'],
                'en': h.get('en', ''),
                'category': h['category'],
                'weight': h['weight'],
                'hex_font': h.get('hex_font', '')
            })
        
        self.send_json(200, {
            'success': True,
            'count': len(hexagrams),
            'hexagrams': hexagrams
        })
    
    def handle_schema(self):
        """获取工具 Schema"""
        schema = {
            'type': 'function',
            'function': {
                'name': 'hex64_encode',
                'description': '将任意输入转为Hex64卦编码特征',
                'parameters': {
                    'type': 'object',
                    'properties': {
                        'input': {
                            'type': 'string',
                            'description': '需要转码的输入内容'
                        }
                    },
                    'required': ['input']
                }
            }
        }
        self.send_json(200, {'success': True, 'tool': schema})
    
    def handle_semantic_lookup(self, query):
        """语义缓存查询"""
        try:
            if query and 'input' in query:
                input_str = query['input'][0]
            else:
                data = self.parse_body()
                input_str = data.get('input', '')
            if not input_str:
                return self.send_json(400, {'success': False, 'error': 'input 必填'})
            fp = semantic_fingerprint(input_str)
            entry = _semantic_cache.get(fp)
            if entry:
                self.send_json(200, {'success': True, 'hit': True, 'fingerprint': fp, 'interpretation': entry['interpretation']})
            else:
                self.send_json(200, {'success': True, 'hit': False, 'fingerprint': fp})
        except Exception as e:
            self.send_json(500, {'success': False, 'error': str(e)})
    
    def handle_semantic_store(self):
        """语义缓存写入"""
        try:
            data = self.parse_body()
            input_str = data.get('input', '')
            interpretation = data.get('interpretation', '')
            fp = data.get('fingerprint')
            if not interpretation:
                return self.send_json(400, {'success': False, 'error': 'interpretation 必填'})
            if not fp and input_str:
                fp = semantic_fingerprint(input_str)
            if not fp:
                return self.send_json(400, {'success': False, 'error': '需要 input 或 fingerprint'})
            _semantic_cache[fp] = {'input': input_str, 'interpretation': interpretation, 'ts': __import__('time').time()}
            self.send_json(200, {'success': True, 'fingerprint': fp})
        except Exception as e:
            self.send_json(500, {'success': False, 'error': str(e)})
    
    def handle_semantic_entries(self):
        """语义缓存条目列表"""
        entries = [{'fingerprint': fp, 'input': e['input'], 'interpretation': e['interpretation']} for fp, e in _semantic_cache.items()]
        self.send_json(200, {'success': True, 'count': len(entries), 'entries': entries})
    
    def handle_semantic_delete(self, fp):
        """删除语义缓存条目"""
        if fp in _semantic_cache:
            del _semantic_cache[fp]
            self.send_json(200, {'success': True})
        else:
            self.send_json(404, {'success': False, 'error': '条目不存在'})
    
    def handle_semantic_stats(self):
        """语义缓存统计"""
        self.send_json(200, {'success': True, 'total': len(_semantic_cache)})


def run_server(port=3456):
    """启动服务器"""
    server = HTTPServer(('0.0.0.0', port), Hex64APIHandler)
    print(f'Hex64 Python API 服务已启动')
    print(f'本地地址: http://localhost:{port}')
    print(f'API 端点:')
    print(f'  POST /api/hex64/encode       - 单次转码')
    print(f'  POST /api/hex64/batch        - 批量转码')
    print(f'  POST /api/hex64/operate      - 易经运算')
    print(f'  POST /api/hex64/compile      - 多语言编译')
    print(f'  GET  /api/hex64/hexagram/:id - 查询指定卦象')
    print(f'  GET  /api/hex64/hexagrams    - 获取所有64卦')
    print(f'  GET  /api/hex64/schema       - 获取工具 Schema')
    print(f'  GET  /api/semantic/lookup    - 语义缓存查询 (?input=)')
    print(f'  POST /api/semantic/store     - 语义缓存写入')
    print(f'  GET  /api/semantic/entries   - 语义缓存条目')
    print(f'  DELETE /api/semantic/entries/:fp - 删除条目')
    print(f'  GET  /api/semantic/stats     - 语义缓存统计')
    print(f'  GET  /health                 - 健康检查')
    print(f'\n按 Ctrl+C 停止服务器')
    
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print('\n服务器已停止')
        server.server_close()


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description='Hex64 Python API 服务')
    parser.add_argument('--port', type=int, default=3456, help='端口号 (默认: 3456)')
    args = parser.parse_args()
    run_server(args.port)
