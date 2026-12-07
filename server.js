
import http from 'node:http';
import os from 'node:os';
import { spawnSync } from 'node:child_process';

const PORT = Number(process.env.PORT || 8080);
const HOST = '0.0.0.0';

const page = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Enzonic HTTP Stream Probe</title>
<style>
body{font:16px/1.6 system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;color:#222}
button{padding:10px 16px;margin:8px 8px 8px 0;cursor:pointer}
pre{background:#f2f3f5;padding:14px;white-space:pre-wrap;min-height:180px;border-radius:6px;overflow-wrap:anywhere}
</style>
</head>
<body>
<h2>Enzonic HTTP Stream Probe</h2>
<p>HTTP health: <a href="/health">/health</a></p>
<p>环境检测：<a href="/env-check">/env-check</a></p>
<p>测试上行和下行 HTTP 流式传输。</p>
<button id="upload">测试上行流式传输</button>
<button id="download">测试下行流式传输</button>
<pre id="log">等待测试...</pre>

<script>
const logEl=document.getElementById('log');
function log(s){logEl.textContent+='\\n'+new Date().toLocaleTimeString()+' '+s;}

document.getElementById('upload').onclick=async()=>{
 logEl.textContent='开始上行流式测试...';
 try{
  let index=0;
  const stream=new ReadableStream({
   async pull(controller){
    if(index>=5){controller.close();return;}
    const data='CHUNK-'+(index+1)+'\\n';
    controller.enqueue(new TextEncoder().encode(data));
    log('客户端发送 '+data.trim());
    index++;
    await new Promise(r=>setTimeout(r,1000));
   }
  });
  const response=await fetch('/stream-upload',{
   method:'POST',
   body:stream,
   duplex:'half',
   headers:{'Content-Type':'application/octet-stream'}
  });
  const result=await response.json();
  log('服务器返回：'+JSON.stringify(result,null,2));
 }catch(e){log('上行测试失败：'+e.message);}
};

document.getElementById('download').onclick=async()=>{
 logEl.textContent='开始下行流式测试...';
 try{
  const response=await fetch('/stream-download');
  if(!response.ok)throw new Error('HTTP '+response.status);
  const reader=response.body.getReader();
  const decoder=new TextDecoder();
  while(true){
   const {done,value}=await reader.read();
   if(done)break;
   const part=decoder.decode(value,{stream:true});
   log('浏览器收到：'+part.trim());
  }
  log('下行测试完成。');
 }catch(e){log('下行测试失败：'+e.message);}
};
</script>
</body>
</html>`;

const server = http.createServer(async (req, res) => {
  const path = new URL(req.url || '/', 'http://localhost').pathname;

  // 环境检测接口
  if (req.method === 'GET' && path === '/env-check') {
    const child = spawnSync(
      process.execPath,
      ['-e', 'process.stdout.write("child-process-ok")'],
      { encoding: 'utf8', timeout: 5000 }
    );

    const commands = {};

    for (const command of ['sh', 'curl', 'unzip']) {
      const result = spawnSync(
        'sh',
        ['-c', `command -v ${command}`],
        { encoding: 'utf8', timeout: 3000 }
      );

      commands[command] = result.error
        ? 'error: ' + result.error.message
        : result.stdout.trim() || 'not found';
    }

    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store'
    });

    res.end(JSON.stringify({
      platform: process.platform,
      architecture: process.arch,
      node_version: process.version,
      os_type: os.type(),
      os_release: os.release(),
      child_process: {
        success: child.status === 0 &&
          child.stdout === 'child-process-ok',
        output: child.stdout?.trim() || '',
        error: child.error?.message || child.stderr?.trim() || null
      },
      commands
    }, null, 2));

    return;
  }
 
  // Xray 原生程序测试结果
  if (req.method === 'GET' && path === '/xray-check') {
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store'
    });

    res.end(JSON.stringify(
      globalThis.xrayCheckResult || {
        status: 'pending',
        message: 'Xray check has not completed'
      },
      null,
      2
    ));

    return;
  }

  // 健康检查
  if (req.method === 'GET' && path === '/health') {
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store'
    });
    res.end(JSON.stringify({
      status: 'ok',
      service: 'enzonic-stream-probe'
    }));
    return;
  }

  // 首页
  if (req.method === 'GET' && path === '/') {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(page);
    return;
  }

  // 上行流式测试
  if (req.method === 'POST' && path === '/stream-upload') {
    const started = Date.now();
    const arrivals = [];
    let bytes = 0;

    req.on('data', chunk => {
      arrivals.push({
        time_ms: Date.now() - started,
        bytes: chunk.length
      });
      bytes += chunk.length;
      console.log('Upload chunk:', arrivals[arrivals.length - 1]);
    });

    req.on('end', () => {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store'
      });
      res.end(JSON.stringify({
        status: 'ok',
        total_bytes: bytes,
        chunk_events: arrivals.length,
        arrivals
      }));
    });

    req.on('error', err => {
      console.error('Upload error:', err.message);
      if (!res.headersSent) res.writeHead(500);
      res.end('Upload error');
    });
    return;
  }

  // 下行流式测试
  if (req.method === 'GET' && path === '/stream-download') {
    res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no'
    });

    for (let i = 1; i <= 5; i++) {
      if (res.destroyed) return;
      res.write('CHUNK-' + i + '\\n');
      console.log('Download chunk:', i);
      await new Promise(resolve => setTimeout(resolve, 1000));
    }

    res.end('DONE\\n');
    return;
  }

  // 其他路径
  res.writeHead(404, {
    'Content-Type': 'text/plain'
  });
  res.end('Not found');
});

server.listen(PORT, HOST, () => {
  console.log(
    'HTTP Stream Probe listening on ' + HOST + ':' + PORT
  );
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
