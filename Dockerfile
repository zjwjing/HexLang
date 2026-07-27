# Hex64 多阶段构建 Dockerfile
# 阶段1: 构建 Node.js 应用
FROM node:20-alpine AS builder

WORKDIR /app

# 复制依赖文件
COPY package*.json ./

# 安装依赖
RUN npm ci --only=production

# 复制源代码
COPY . .

# 阶段2: 运行 Node.js 应用
FROM node:20-alpine AS node-runner

WORKDIR /app

# 从构建阶段复制文件
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/src ./src
COPY --from=builder /app/bin ./bin
COPY --from=builder /app/data ./data
COPY --from=builder /app/examples ./examples
COPY --from=builder /app/package.json ./

# 暴露端口
EXPOSE 3456 3457

# 健康检查
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "require('http').get('http://localhost:3456/health', (r) => { process.exit(r.statusCode === 200 ? 0 : 1) })"

# 启动命令
CMD ["node", "examples/api-server.js"]

# 阶段3: Python 运行器
FROM python:3.11-slim AS python-runner

WORKDIR /app

# 安装系统依赖
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    && rm -rf /var/lib/apt/lists/*

# 复制依赖文件
COPY requirements.txt .

# 安装 Python 依赖
RUN pip install --no-cache-dir -r requirements.txt

# 复制源代码
COPY . .

# 暴露端口
EXPOSE 3458

# 健康检查
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:3458/health')" || exit 1

# 启动命令
CMD ["python", "examples/api_server.py", "--port", "3458"]

# 阶段4: Nginx 反向代理（可选）
FROM nginx:alpine AS nginx

# 复制 Nginx 配置
COPY docker/nginx.conf /etc/nginx/nginx.conf

# 暴露端口
EXPOSE 80

# 依赖于其他服务
CMD ["nginx", "-g", "daemon off;"]
