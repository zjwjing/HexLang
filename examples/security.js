/**
 * Hex64 API 安全中间件
 * 
 * 提供速率限制、API密钥认证、请求验证等功能
 */

import crypto from 'node:crypto';

/**
 * 速率限制器
 */
export class RateLimiter {
  constructor(options = {}) {
    this.windowMs = options.windowMs || 60000; // 1分钟
    this.maxRequests = options.maxRequests || 100;
    this.message = options.message || '请求过于频繁，请稍后再试';
    this.clients = new Map();
    
    // 定期清理过期记录（unref 避免阻止进程退出）
    setInterval(() => this.cleanup(), this.windowMs).unref();
  }
  
  /**
   * 检查是否超出速率限制
   */
  check(clientId) {
    const now = Date.now();
    const client = this.clients.get(clientId) || { count: 0, resetTime: now + this.windowMs };
    
    if (now > client.resetTime) {
      client.count = 0;
      client.resetTime = now + this.windowMs;
    }
    
    client.count++;
    this.clients.set(clientId, client);
    
    return {
      allowed: client.count <= this.maxRequests,
      remaining: Math.max(0, this.maxRequests - client.count),
      resetTime: client.resetTime
    };
  }
  
  /**
   * 清理过期记录
   */
  cleanup() {
    const now = Date.now();
    for (const [clientId, client] of this.clients.entries()) {
      if (now > client.resetTime) {
        this.clients.delete(clientId);
      }
    }
  }
  
  /**
   * 获取客户端ID
   */
  getClientId(req) {
    return req.headers['x-forwarded-for'] || 
           req.socket.remoteAddress || 
           req.connection.remoteAddress || 
           'unknown';
  }
  
  /**
   * 中间件函数
   */
  middleware(req, res) {
    const clientId = this.getClientId(req);
    const result = this.check(clientId);
    
    res.setHeader('X-RateLimit-Limit', this.maxRequests);
    res.setHeader('X-RateLimit-Remaining', result.remaining);
    res.setHeader('X-RateLimit-Reset', Math.ceil(result.resetTime / 1000));
    
    if (!result.allowed) {
      return {
        allowed: false,
        status: 429,
        message: this.message
      };
    }
    
    return { allowed: true };
  }
}

/**
 * API密钥认证器
 */
export class ApiKeyAuth {
  constructor(options = {}) {
    this.apiKeys = new Map();
    this.headerName = options.headerName || 'x-api-key';
    this.queryParam = options.queryParam || 'api_key';
    this.required = options.required !== false;
    // 查询参数携带密钥会进入 URL / 日志 / Referer，默认禁用，需显式开启
    this.allowQueryKey = options.allowQueryKey === true;
    
    // 加载预设的API密钥
    if (options.keys) {
      for (const key of options.keys) {
        this.apiKeys.set(key.id, {
          key: key.key,
          name: key.name || 'Unnamed',
          permissions: key.permissions || ['read'],
          rateLimit: key.rateLimit || 100,
          createdAt: key.createdAt || new Date().toISOString()
        });
      }
    }
  }
  
  /**
   * 生成API密钥
   */
  static generateKey() {
    return {
      id: crypto.randomBytes(16).toString('hex'),
      key: crypto.randomBytes(32).toString('hex')
    };
  }
  
  /**
   * 验证API密钥
   */
  validate(apiKey) {
    if (typeof apiKey !== 'string' || apiKey.length === 0) return null;

    // 固定长度摘要 + 恒定时间比较，避免按字符比较的时序侧信道；
    // 遍历全部密钥（不提前退出），匹配结果只保留第一个以维持原有语义。
    const provided = crypto.createHash('sha256').update(apiKey).digest();
    let matched = null;
    for (const [id, keyData] of this.apiKeys.entries()) {
      const expected = crypto.createHash('sha256').update(String(keyData.key)).digest();
      if (crypto.timingSafeEqual(provided, expected) && !matched) {
        matched = {
          id,
          name: keyData.name,
          permissions: keyData.permissions,
          rateLimit: keyData.rateLimit
        };
      }
    }
    return matched;
  }
  
  /**
   * 添加API密钥
   */
  addKey(id, keyData) {
    this.apiKeys.set(id, keyData);
    return id;
  }
  
  /**
   * 移除API密钥
   */
  removeKey(id) {
    return this.apiKeys.delete(id);
  }
  
  /**
   * 中间件函数
   */
  middleware(req, res) {
    // 优先从 Header 获取；查询参数默认禁用（显式 allowQueryKey 才启用）
    const fromQuery = this.allowQueryKey
      ? new URL(req.url, `http://${req.headers.host}`).searchParams.get(this.queryParam)
      : null;
    const apiKey = req.headers[this.headerName] || fromQuery;
    
    if (!apiKey && this.required) {
      return {
        allowed: false,
        status: 401,
        message: '缺少API密钥'
      };
    }
    
    if (apiKey) {
      const client = this.validate(apiKey);
      if (!client) {
        return {
          allowed: false,
          status: 403,
          message: '无效的API密钥'
        };
      }
      
      return {
        allowed: true,
        client
      };
    }
    
    return { allowed: true };
  }
}

/**
 * 请求验证器
 */
export class RequestValidator {
  constructor(options = {}) {
    this.maxBodySize = options.maxBodySize || 1024 * 1024; // 1MB
    this.allowedOrigins = options.allowedOrigins || ['*'];
    this.requiredFields = options.requiredFields || {};
  }
  
  /**
   * 验证请求体大小
   */
  validateBodySize(contentLength) {
    if (contentLength > this.maxBodySize) {
      return {
        valid: false,
        message: `请求体过大，最大允许 ${this.maxBodySize} 字节`
      };
    }
    return { valid: true };
  }
  
  /**
   * 验证CORS
   */
  validateOrigin(origin) {
    if (!origin) return { valid: true };
    
    if (this.allowedOrigins.includes('*')) {
      return { valid: true };
    }
    
    if (this.allowedOrigins.includes(origin)) {
      return { valid: true };
    }
    
    return {
      valid: false,
      message: '不允许的来源'
    };
  }
  
  /**
   * 验证必需字段
   */
  validateRequiredFields(data, endpoint) {
    const required = this.requiredFields[endpoint];
    if (!required) return { valid: true };
    
    for (const field of required) {
      if (!(field in data)) {
        return {
          valid: false,
          message: `缺少必需字段: ${field}`
        };
      }
    }
    
    return { valid: true };
  }
  
  /**
   * 中间件函数
   */
  middleware(req, res, data) {
    // 验证请求体大小
    const contentLength = parseInt(req.headers['content-length'] || '0');
    const sizeCheck = this.validateBodySize(contentLength);
    if (!sizeCheck.valid) {
      return {
        valid: false,
        status: 413,
        message: sizeCheck.message
      };
    }
    
    // 验证来源
    const origin = req.headers['origin'];
    const originCheck = this.validateOrigin(origin);
    if (!originCheck.valid) {
      return {
        valid: false,
        status: 403,
        message: originCheck.message
      };
    }
    
    // 验证必需字段
    const url = new URL(req.url, `http://${req.headers.host}`);
    const endpoint = url.pathname;
    const fieldsCheck = this.validateRequiredFields(data, endpoint);
    if (!fieldsCheck.valid) {
      return {
        valid: false,
        status: 400,
        message: fieldsCheck.message
      };
    }
    
    return { valid: true };
  }
}

/**
 * 安全中间件组合
 */
export class SecurityMiddleware {
  constructor(options = {}) {
    this.rateLimiter = new RateLimiter(options.rateLimit);
    this.apiKeyAuth = new ApiKeyAuth(options.apiKey);
    this.requestValidator = new RequestValidator(options.validator);
  }
  
  /**
   * 组合中间件
   */
  middleware(req, res, data) {
    // 1. 速率限制
    const rateLimitResult = this.rateLimiter.middleware(req, res);
    if (!rateLimitResult.allowed) {
      return rateLimitResult;
    }
    
    // 2. API密钥认证
    const authResult = this.apiKeyAuth.middleware(req, res);
    if (!authResult.allowed) {
      return authResult;
    }
    
    // 3. 请求验证
    const validationResult = this.requestValidator.middleware(req, res, data);
    if (!validationResult.valid) {
      return validationResult;
    }
    
    return {
      allowed: true,
      client: authResult.client
    };
  }
}

/**
 * 创建安全中间件实例
 */
export function createSecurityMiddleware(options = {}) {
  return new SecurityMiddleware(options);
}
