FROM node:20-alpine AS builder

WORKDIR /app

# 复制 package.json 和 package-lock.json（如果有）
COPY package*.json ./

# 安装依赖
RUN npm install

# 复制源码
COPY . .

# 编译 TypeScript
RUN npm run build

# 构建生产镜像
FROM node:20-alpine

WORKDIR /app

# 从 builder 阶段复制编译后的文件和依赖描述文件
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/package*.json ./

# 仅安装生产环境依赖
RUN npm install --omit=dev

# 暴露端口
EXPOSE 3000

# 环境变量配置
ENV PORT=3000
ENV NODE_ENV=production

# 启动服务
CMD ["npm", "start"]