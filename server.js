// 飞书机器人生存检查 + 闲鱼采集服务
// Render 通过 HTTP 端口判断服务是否存活

const http = require('http');
const { spawn } = require('child_process');
const path = require('path');

const PORT = process.env.PORT || 3000;

// 健康检查 HTTP 服务
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Bot is running\n');
});

server.listen(PORT, () => {
  console.log(`Health check listening on port ${PORT}`);
});

// 启动 Bot（在同一个进程里）
console.log('Starting Xianyu Bot...');
const botProcess = spawn('node', [path.join(__dirname, 'xianyu_bot_cloud.js')], {
  stdio: 'inherit',
  env: { ...process.env }
});

botProcess.on('close', (code) => {
  console.log(`Bot exited with code ${code}, restarting...`);
  // Render 检测到进程退出会重启整个服务
  process.exit(1);
});

// 优雅退出
process.on('SIGTERM', () => {
  botProcess.kill('SIGTERM');
  server.close();
  process.exit(0);
});
