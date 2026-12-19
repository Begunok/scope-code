import net from 'node:net';
const port=Number(process.argv[2]),token=process.env.SCOPE_WEB_PROXY_TOKEN;
if (!Number.isInteger(port)||port<1024||port>65535||!/^[A-Za-z0-9_-]{32,100}$/.test(token??''))process.exit(1);
const connection=net.connect({host:'127.0.0.1',port});
connection.once('connect',()=>{
 connection.write('SCOPE_PROXY '+token+'\n');
 process.stdin.pipe(connection);connection.pipe(process.stdout);
});
connection.on('error',()=>process.exitCode=1);
connection.once('close',()=>process.stdin.pause());
process.stdout.on('error',()=>connection.destroy());
