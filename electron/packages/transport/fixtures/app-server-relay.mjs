// Stand-in `codex app-server` for the app-server client tests: relays its stdio to a TCP socket the test owns
// (BRIGADIR_APP_SERVER_PORT), so the test plays the server line by line. The first line on the socket is
// `{"hello":{argv,cwd}}`; stdin goes to the socket and the socket to stdout untouched. The socket closing ends
// the process with code 3 (a reset too). Never calls a backend.
import { connect } from 'node:net';
const socket = connect(Number(process.env.BRIGADIR_APP_SERVER_PORT), '127.0.0.1');
socket.write(JSON.stringify({ hello: { argv: process.argv.slice(2), cwd: process.cwd() } }) + '\n');
if (process.env.BRIGADIR_APP_SERVER_STDERR) process.stderr.write(process.env.BRIGADIR_APP_SERVER_STDERR);
process.stdin.pipe(socket);
socket.pipe(process.stdout);
socket.on('close', () => process.exit(3));
socket.on('error', () => process.exit(3));
process.stdin.on('end', () => socket.end());
