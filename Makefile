dev:
	npm run dev

build:
	npm run build

test:
	npm test

test-unit:
	npm run test:unit

test-integration:
	npm run test:integration

lint:
	npm run lint

typecheck:
	npm run typecheck

clean:
	node -e "const fs=require('node:fs');const path=require('node:path');fs.rmSync('dist',{recursive:true,force:true});if(fs.existsSync('data')){for(const entry of fs.readdirSync('data')){if(entry.endsWith('.db')){fs.rmSync(path.join('data',entry),{force:true});}}}"
