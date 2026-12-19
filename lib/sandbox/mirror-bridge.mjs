// QEMU starts one bridge per bootstrap connection. It has exactly one target:
// the authenticated local process' private package mirror.
import net from 'node:net';
const port=Number(process.argv.at(-1));
if(!Number.isInteger(port)||port<1024||port>65535)process.exit(2);
const s=net.connect(port,'127.0.0.1');
const finish=()=>{process.stdin.unpipe(s);process.stdin.pause();s.destroy();};
s.setTimeout(180000,finish);
s.once('error',finish);
s.once('close',finish);
process.stdin.pipe(s,{end:false});
s.pipe(process.stdout,{end:false});
process.stdin.once('end',finish);
process.stdout.once('error',finish);
