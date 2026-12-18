import {readFile,writeFile,mkdir,cp} from 'node:fs/promises';
const rules=await readFile('worker/simulation.mjs','utf8'),server=await readFile('worker/index.mjs','utf8');
await mkdir('dist/server',{recursive:true});await mkdir('dist/.openai',{recursive:true});
await writeFile('dist/server/index.js',rules.replaceAll('export ','')+'\n'+server.replace(/^import .*\n/,''));
await cp('.openai/hosting.json','dist/.openai/hosting.json');
