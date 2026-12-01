/**
 * Hex64 WebSocket API 服务
 * 
 * 提供 WebSocket 实时通信接口，支持实时编码和运算
 * 
 * 启动方式：
 *   node examples/ws-server.js
 *
 * 环境变量：
 *   HOST                - 绑定地址（缺省 127.0.0.1）
 *   WS_ALLOWED_ORIGINS  - Origin 白名单，逗号分隔（本机缺省 *，非本机缺省仅非浏览器客户端）
 * 
 * WebSocket 消息格式：
 *   请求: { "type": "encode|operate|compile", "data": {...} }
 *   响应: { "type": "result|error", "data": {...} }
 * 
 * 事件:
 *   { "type": "subscribe", "channel": "hexagram:*" }
 *   { "type": "unsubscribe", "channel": "hexagram:*" }
 */

import crypto from 'node:crypto';
import { Hex64Engine } from '../src/core.js';
import { HEXAGRAMS, TAG_TO_OP } from '../src/database.js';
import { compileHex } from '../src/compiler.js';

const engine = new Hex64Engine();

/**
 * 生成唯一请求ID
 */
function generateId() {
  return Math.random().toString(36).substring(2, 15);
}

/**
 * 处理编码请求
 */
function handleEncode(data) {
  const { input, include_features = true, include_compiled = false } = data;
  
  if (!input || typeof input !== 'string') {
    throw new Error('输入必须是非空字符串');
  }

  const result = engine.tranceive(input);
  
  const response = {
    input,
    hexagram: {
      index: result.hexCode.index,
      name: result.hexCode.name,
      pinyin: result.hexCode.pinyin,
      english: result.hexCode.en,
      category: result.hexCode.category,
      tags: result.hexCode.tags,
      weight: result.hexCode.weight,
      binary: result.hexCode.bin
    },
    pseudoCode: result.pseudoCode
  };

  if (include_features) {
    response.features = {
      vector: result.featureVec,
      controlSignal: result.controlSignal
    };
  }

  if (include_compiled) {
    response.compiled = compileHex(result.hexCode);
  }

  return response;
}

/**
 * 处理运算请求
 */
function handleOperate(data) {
  const { op, input, second } = data;
  
  const validOps = ['cuo', 'zong', 'bian', 'AND', 'OR', 'XOR', 'hu'];
  if (!validOps.includes(op)) {
    throw new Error(`不支持的运算: ${op}，支持的运算: ${validOps.join(', ')}`);
  }

  if (!input || typeof input !== 'string') {
    throw new Error('input 必须是非空字符串');
  }

  const result = engine.operate(op, input, second);
  const inputHex = engine.lookup(input);
  const resultHex = HEXAGRAMS.find(h => h.bin === result.resultBin);

  return {
    operation: op,
    input: {
      name: inputHex.name,
      binary: inputHex.bin
    },
    result: {
      name: resultHex ? resultHex.name : '自定义',
      binary: result.resultBin
    },
    detail: result.detail
  };
}

/**
 * 处理编译请求
 */
function handleCompile(data) {
  const { input, languages = ['js', 'py', 'rs', 'go'] } = data;
  
  if (!input || typeof input !== 'string') {
    throw new Error('input 必须是非空字符串');
  }

  const hex = engine.lookup(input);
  const compiled = compileHex(hex);
  
  const result = {};
  if (languages.includes('js')) result.js = compiled.js;
  if (languages.includes('py')) result.py = compiled.py;
  if (languages.includes('rs')) result.rs = compiled.rs;
  if (languages.includes('go')) result.go = compiled.go;

  return {
    input,
    hexagram: {
      name: hex.name,
      binary: hex.bin
    },
    compiled: result
  };
}

/**
 * 处理WebSocket消息
 */
function handleMessage(ws, message) {
  try {
    const msg = JSON.parse(message);
    const { type, data = {}, id } = msg;
    
    let result;
    
    switch (type) {
      case 'encode':
        result = handleEncode(data);
        break;
      case 'operate':
        result = handleOperate(data);
        break;
      case 'compile':
        result = handleCompile(data);
        break;
      case 'ping':
        result = { pong: true, timestamp: Date.now() };
        break;
      case 'info':
        result = {
          version: '1.2.4',
          hexagrams: HEXAGRAMS.length,
          tagToOp: Object.keys(TAG_TO_OP).length,
          operations: ['cuo', 'zong', 'bian', 'AND', 'OR', 'XOR', 'hu']
        };
        break;
      default:
        throw new Error(`未知消息类型: ${type}`);
    }
    
    ws.send(JSON.stringify({
      type: 'result',
      id: id || generateId(),
      data: result
    }));
  } catch (error) {
    ws.send(JSON.stringify({
      type: 'error',
      id: msg?.id || generateId(),
      error: error.message
    }));
  }
}

/**
 * 启动 WebSocket 服务器
 * @param {number} port - 端口号
 * @returns {Promise<import('http').Server>}
 */
export async function startWebSocketServer(port = 3458, options = {}) {
  const http = await import('node:http');

  const host = options.host ?? process.env.HOST ?? '127.0.0.1';
  const quiet = options.quiet === true || !!process.env.HEX64_TEST_QUIET;
  const loopback = ['127.0.0.1', '::1', 'localhost', '::ffff:127.0.0.1'].includes(String(host).toLowerCase());
  const envOrigins = process.env.WS_ALLOWED_ORIGINS?.split(',').map(s => s.trim()).filter(Boolean);
  const allowedOrigins = options.allowedOrigins ?? envOrigins ?? (loopback ? ['*'] : []);
  const isOriginAllowed = (origin) => !origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin);

  const server = http.createServer((req, res) => {
    // HTTP 降级响应
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('Hex64 WebSocket Server - Use WebSocket connection');
  });
  
  // 简单的 WebSocket 实现（无需外部依赖）
  const clients = new Set();
  const closeHttpConnections = server.closeAllConnections?.bind(server);
  server.closeAllConnections = () => {
    closeHttpConnections?.();
    for (const socket of clients) socket.destroy();
    clients.clear();
  };
  
  server.on('upgrade', (request, socket, head) => {
    // Origin 白名单：阻止恶意站点借浏览器 WebSocket 连接本地服务
    if (!isOriginAllowed(request.headers.origin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Type: text/plain\r\n\r\nForbidden: origin not allowed\r\n');
      socket.destroy();
      return;
    }

    // WebSocket 握手
    const key = request.headers['sec-websocket-key'];
    if (!key) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\nMissing Sec-WebSocket-Key\r\n');
      socket.destroy();
      return;
    }
    const acceptKey = generateAcceptKey(key);
    
    socket.write([
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${acceptKey}`,
      '',
      ''
    ].join('\r\n'));
    
    clients.add(socket);
    if (!quiet) console.log(`客户端已连接 (当前 ${clients.size} 个连接)`);

    // 创建 ws 对象（必须在 data 事件回调之前定义，避免 TDZ）
    const ws = {
      send: (data) => {
        try {
          const frame = createWebSocketFrame(data);
          socket.write(frame);
        } catch (e) {
          console.error('发送消息失败:', e.message);
        }
      },
      close: () => {
        socket.end();
      }
    };

    socket.on('data', (data) => {
      const message = parseWebSocketFrame(data);
      if (message) {
        handleMessage(ws, message);
      }
    });
    
    socket.on('close', () => {
      clients.delete(socket);
      if (!quiet) console.log(`客户端已断开 (当前 ${clients.size} 个连接)`);
    });
    
    socket.on('error', (err) => {
      console.error('WebSocket 错误:', err.message);
      clients.delete(socket);
    });
  });
  
  return new Promise((resolve) => {
    server.listen(port, host, () => {
      // 测试环境静默：并行测试时子进程 stdout 的高频日志会污染
      // node --test 的 IPC 通道，导致 "Unable to deserialize cloned data"。
      if (!quiet) {
        console.log(`Hex64 WebSocket 服务已启动`);
        console.log(`绑定地址: ${host} · 本地地址: ws://localhost:${port}`);
        if (!loopback) console.warn(`⚠ 非本地绑定：Origin 白名单 ${allowedOrigins.length ? allowedOrigins.join(',') : '(仅非浏览器客户端)'}`);
        console.log(`支持的消息类型:`);
        console.log(`  encode   - 单次转码`);
        console.log(`  operate  - 易经运算`);
        console.log(`  compile  - 多语言编译`);
        console.log(`  ping     - 心跳检测`);
        console.log(`  info     - 服务信息`);
      }
      resolve(server);
    });
  });
}

/**
 * 生成 WebSocket Accept Key
 */
function generateAcceptKey(key) {

  const hash = crypto.createHash('sha1');
  hash.update(key + '258EAFA5-E914-47DA-95CA-5AB5DC11C5C0');
  return hash.digest('base64');
}

/**
 * 解析 WebSocket 帧
 */
function parseWebSocketFrame(buffer) {
  if (buffer.length < 2) return null;
  
  const opcode = buffer[0] & 0x0f;
  const masked = (buffer[1] & 0x80) !== 0;
  let payloadLength = buffer[1] & 0x7f;
  let offset = 2;
  
  if (payloadLength === 126) {
    payloadLength = buffer.readUInt16BE(2);
    offset = 4;
  } else if (payloadLength === 127) {
    payloadLength = Number(buffer.readBigUInt64BE(2));
    offset = 10;
  }
  
  let maskKey;
  if (masked) {
    maskKey = buffer.slice(offset, offset + 4);
    offset += 4;
  }
  
  let payload = buffer.slice(offset, offset + payloadLength);
  
  if (masked) {
    for (let i = 0; i < payload.length; i++) {
      payload[i] ^= maskKey[i % 4];
    }
  }
  
  if (opcode === 0x01) { // 文本帧
    return payload.toString('utf8');
  }
  
  return null;
}

/**
 * 创建 WebSocket 帧
 */
function createWebSocketFrame(data) {
  const payload = Buffer.from(data, 'utf8');
  const payloadLength = payload.length;
  
  let header;
  if (payloadLength < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81; // FIN + 文本帧
    header[1] = payloadLength;
  } else if (payloadLength < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(payloadLength, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(payloadLength), 2);
  }
  
  return Buffer.concat([header, payload]);
}

// 直接运行时启动服务器
if (import.meta.url === `file://${process.argv[1]}`) {
  startWebSocketServer();
}

export default { startWebSocketServer };
