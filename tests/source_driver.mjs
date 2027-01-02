import {checkLibrary} from "./library_driver.mjs";
import {checkScan} from "./bootstrap_scan.mjs";
import {checkScalarIR} from './scalar_ir.mjs';
import {regionCases,checkRegions} from './region_driver.mjs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync,openSync,closeSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';

const [, , driver, clang] = process.argv;
assert(driver);
const dir = mkdtempSync(join(tmpdir(),'atto-source-'));
const wrap = expr => 'pub fnc main(): int { return '+expr+'; }';
function compile(bytes) {
    const file = join(dir,'external.atto');
    writeFileSync(file,bytes);
    const fd = openSync(file,'r');
    try {
        return spawnSync(resolve(driver),[],{stdio:[fd,'pipe','pipe'],encoding:'utf8',timeout:5000});
    } finally {closeSync(fd);}
}
try {
    const positive = [
        [readFileSync('tests/fixtures/return42.atto'),42],
        [wrap('7-2*3'),1],[wrap('0-64'),-64],[wrap('63'),63],
        ['pub\tfnc main( ) : int {\r\n return 0;} ',0],
        [wrap('9').padEnd(65536),9],[wrap('4 * 8 + 11'),43]
    ];
    for (const [bytes,value] of positive) {
        const p=compile(bytes);
        assert.equal(p.status,0,p.stderr);
        assert.equal(p.stderr,'');
        assert.equal(p.stdout,'define i32 @main() {\n  ret i32 '+value+'\n}\n');
        if (clang) {
            const exe=join(dir,'guest'+value);
            const linked=spawnSync(clang,['-x','ir','-','-o',exe],{input:p.stdout,encoding:'utf8',timeout:15000});
            assert.equal(linked.status,0,linked.stderr);
            assert.equal(spawnSync(exe,[],{timeout:5000}).status,value & 255);
        }
    }
    const negative = [
        ['',-40,0,0],['pub',-40,3,3],['pubx',-40,0,4],
        ['pub fnc main2',-40,8,13],['pub fnc main(): bool',-40,16,20],
        [wrap('1 2'),-30],[wrap(''),-24],[wrap('1+'),-24],[wrap('1x'),-4],
        [wrap('10000'),-31],[wrap('9999*2'),-32],[wrap('64'),-6],[wrap('0-65'),-5],
        [wrap('x'),-41],[wrap('1/2'),-1],[wrap('1')+'x',-40],
        [wrap('1')+'\0',-1],[wrap('1').slice(0,-1),-40],
        [wrap('1').padEnd(65537),-21,65536,65537],
        [Buffer.from([255]),-1,0,1],['a'.repeat(65536),-40,0,65536]
    ];
    for (const [bytes,code,start,end] of negative) {
        const p=compile(bytes);
        assert.equal(p.status,1,p.stderr);
        assert.equal(p.stdout,'');
        const d=JSON.parse(p.stderr);
        assert.equal(d.code,code,p.stderr);
        assert(d.start>=0 && d.start<=d.end && d.end<=bytes.length);
        if (start!==undefined) assert.deepEqual(d,{code,start,end});
    }
    console.log({positive:positive.length,negative:negative.length,nativeLink:!!clang});
} finally {rmSync(dir,{recursive:true,force:true});}

// Wider integer-only profile. Compare all 64 bits before checking POSIX status.
const unit = expr => 'pub fnc main(): int { return '+expr+'; }';
const fn = 'fnc sub(int x,int y): int { return x-y; }';
const locals=body=>'pub fnc main(): int { '+body+' }';
const down='fnc down(int n): int {if n eq 0 {return 0;} let x=n; let y=down(n-1); return x+y;}';
const parity='fnc even(int n): bool {if n eq 0 {return true;} return odd(n-1);}'+
    'fnc odd(int n): bool {if n eq 0 {return false;} return even(n-1);}';
const arenaParser=readFileSync('tests/fixtures/span_parser.atto','utf8');
const parser=readFileSync('src/bootstrap_span.atto','utf8');
const parserCall = source => 'parse_digits(['+[...Buffer.from(source)].join(',')+'])';
const samples=new Map([['12+3*4',24n],[' 1 + 2 ',3n],['99999999',99999999n],
    ['0*7+1',1n],['2*3*4',24n],['1+2*3+4',11n],['42',42n]]);
for(const a of [0,2,17]) for(const b of [0,3,11]) for(const c of [1,4]) {
    samples.set(a+'+'+b+'*'+c,BigInt(a+b*c));
    samples.set(a+'*'+b+'+'+c,BigInt(a*b+c));
}
const errors=new Map([['',-1n],['   ',-4n],['1+',-3n],['1 + ',-5n],['1 2',-3n],
    ['*3',-1n],['3+*4',-3n],['2/3',-2n],['1+z',-3n],['1**2',-3n]]);
samples.set('1+'.repeat(31)+'1',32n);
samples.set('2*'.repeat(31)+'1',1n<<31n);
samples.set('9223372036854775807',9223372036854775807n);
for(let edge=9;edge<63;edge+=9) {
    samples.set(' '.repeat(edge-1)+'42+3*2',48n);
    errors.set(' '.repeat(edge)+'x',-1n-BigInt(edge));
}
samples.set(' '.repeat(61)+'42',42n);
errors.set(' '.repeat(62)+'x',-63n);
errors.set('1+'.repeat(31)+' ',-64n);
samples.set(' '.repeat(1022)+'42',42n);
samples.set('123'+ ' '.repeat(100)+'+4*5',143n);
errors.set(' '.repeat(800)+'x',-801n);
errors.set('4\x002',-2n);
// Retain all of the fixed-arena AST tests, including its two resource limits.
const arenaCases=[...samples,...errors,['1+'.repeat(32)+'1',-64n],['9'.repeat(1025),-1n]];
samples.set('1+'.repeat(32)+'1',33n);
samples.set('1+'.repeat(73)+'2*3',79n);
samples.set(' '.repeat(1023)+'42+3',45n);
samples.set(' '.repeat(1023)+'4+2*5',14n);
errors.set(' '.repeat(1022)+'1 2',-1025n);
errors.set('1+'.repeat(70)+'*2',-141n);
errors.set(' '.repeat(1080)+'x',-1081n);
const readByte='pub fnc read(Array<byte> data,int i):int {return data[i];}';
const point='define struct Point as int x; int y; end ';
const fullArray='['+Array(64).fill(0).join(',')+']';
const sixArrays=Array.from({length:6},(_,i)=>'let a'+i+'='+fullArray+';').join('');
const contracts=JSON.parse(readFileSync('tests/fixtures/bootstrap-contracts.json','utf8'));
for(const c of contracts.scalar) {
    const bytes=Buffer.from(c.source);
    assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),c.git_blob_sha1,c.id);
}
const sizes='import module sizes from "atto.core/size_math";\n';
const bounds='import module bounds from "core/byte_bounds.atto";\n';
const arena='import module a from "atto.alloc/arena_lifecycle";';
const water='import module w from "atto.std/stream_watermarks";';
const mathHashCellGuest=readFileSync('contracts/core-math-hash-cell-v1/guest.atto','utf8')
 .replace(/^import module (math|hash|cell) from "\.\.\/\.\.\/library\/atto\.core\/\1\.atto";$/gm,(_,unitName)=>`import module ${unitName} from core.${unitName};`);
const good = [
    [unit('12 ^^ 10'),6n],[unit('-9223372036854775808 ^^ -1'),9223372036854775807n],
    [unit('1^^2^^4'),7n],[unit('1 ^^ 2+1'),2n],
    [unit('if true ^^ false then 1 else 0 fi'),1n],
    [unit('if false && true ^^ true then 1 else 0 fi'),0n],
    [unit('if true xor 1 eq 1 then 1 else 0 fi'),0n],
    [unit('if false or true and not false then 1 else 0 fi'),1n],
    [unit('if true or false and false then 1 else 0 fi'),1n],
    [unit('if not false and false then 1 else 0 fi'),0n],
    [unit('if (false and 1/0 eq 1) or true then 1 else 0 fi'),1n],
    ['define module option {pub fnc or(int a,int b):int {return a+b;}}'+unit('option.or(40,2)'),42n],
    ['fnc xor(int n):int {return n*2;}'+unit('xor(21)'),42n],
    [mathHashCellGuest,42n],
    ['pub fnc main():int {if true; do return 42; fi return 0;}',42n],
    [arena+unit('if a.arena_can_free(true,true,0,0,0,0,0) && !a.arena_can_free(true,true,0,1,0,0,0) then 42 else 0 fi'),42n,['--allocator-provider=bounded-arena']],
    [water+unit('if w.stream_should_pause(8,8) && !w.stream_can_accept(9223372036854775807,1,9223372036854775807) then 42 else 0 fi'),42n,['--profile=std']],
    [water+arena+unit('if w.stream_may_resume(3,4,10) then a.arena_next_generation(41,50) else 0 fi'),42n,['--profile=std','--allocator-provider=bounded-arena']],
    ...contracts.scalar.filter(c=>c.kind==='positive').map(c=>[c.source,BigInt(c.expected_i64)]),
    [sizes+unit('sizes.clamp_int(99,0,42)'),42n],
    [unit('if 1 != 2 then 42 else 0 fi'),42n],
    [sizes+bounds+unit('if sizes.size_mul_fits(12,4,48) && !sizes.size_add_fits(9223372036854775807,1,9223372036854775807) && bounds.byte_range_valid(4,3,1) then 42 else 0 fi'),42n],
    [sizes+'fnc clamp_int(int x):int {return x;}'+unit('sizes.clamp_int(99,0,40)+clamp_int(2)'),42n],
    ['import module id from "atto.core/identity";'+unit('id.identity(42)'),42n],
    ['import module id from core.identity;'+unit('id.identity(42)'),42n],
    ["import module id from 'core.identity' ;"+unit('id.identity(42)'),42n],
    ['import module a from alloc.arena_lifecycle;'+unit('if a.arena_can_free(true,true,0,0,0,0,0) then 42 else 0 fi'),42n,['--allocator-provider=bounded-arena']],
    ['import module w from std.stream_watermarks;'+unit('if w.stream_should_pause(8,8) then 42 else 0 fi'),42n,['--profile=std']],
    [contracts.core['stdlib/core/size_math.atto']+unit('if size_mul_fits(12,4,48) && !size_mul_fits(12,5,48) && size_mul_fits(0,9223372036854775807,0) then clamp_int(99,0,42) else 0 fi'),42n],
    [contracts.core['stdlib/core/byte_bounds.atto']+unit('if byte_u8_valid(255) && !byte_range_valid(9223372036854775807,9223372036854775807,1) then 42 else 0 fi'),42n],
    [readByte+unit('read([0,128,255],2)'),255n],
    [unit('length([])')+'fnc length(Array<byte> x):int {return x.length;}',0n],
    [readByte+'fnc outer(Array<byte> a):int {return read([42],0)+read(a,1)+a[0];}'+unit('outer([7,128])'),177n],
    [unit('pair([9], [17,2])')+'fnc pair(Array<byte> x,Array<byte> y):int {return x[0]+y[0]+y.length;}',28n],
    [locals(sixArrays+'let tail=[0,1,2,3,4,5,6]; return tail[6];'),6n],
    [point+locals('val Point p=Point{y:20,x:2}; return p.x+2*p.y;'),42n],
    ['define struct Flag as bool ok; int n; end '+locals('let Flag f=Flag{n:42,ok:true}; return if f.ok then f.n else 0 fi;'),42n],
    [point+locals('val Point a=Point{x:2,y:3}; val Point b=Point{y:a.x,x:a.y}; return b.x*10+b.y;'),32n],
    [arenaParser+unit(parserCall('12+3*4')),24n],
    [arenaParser+unit(parserCall('1+'.repeat(31)+'1')),32n],
    [parser+unit(parserCall('12+3*4')),24n],
    [`// Expected process exit: 42. Compile and execute with each backend.
// No host-language replacement or constant success return is evidence.
fnc scalar(bool a, bool b): bool {
  return Xor(a, b) && !And(a, b) && Or(a, b);
}

pub fnc main(): int {
  val bool scalar_xor = Xor(true, false);
  val bool scalar_and = And(true, false);
  val bool scalar_or = Or(true, false);
  val bool array_xor = Xor([true, false]);
  val bool array_and = And([true, false, true, true, true]);
  val bool array_or = Or([true, false, true, false]);
  if !scalar_xor || scalar_and || !scalar_or then return 1; fi
  if !array_xor || array_and || !array_or then return 2; fi
  if !scalar(true, false) || !scalar(false, true) || scalar(true, true) || scalar(false, false) then return 3; fi
  if !And([]) || Or([]) || Xor([]) then return 4; fi
  if And([false]) || !Or([true]) || !Xor([true]) || Xor([false]) then return 5; fi
  if !Xor([true, true, true]) || Xor([true, true]) then return 6; fi
  val Array<bool> values = [true, false, true];
  if And(values) || !Or(values) || Xor(values) || !values[0] then return 7; fi
  return 42;
}
`,42n],
    [locals('let Array<int> a=[1,2,3]; set a[1]=a[0]+a[2]; return a[1];'),4n],
    [locals('let a=[true,false]; set a[1]=true; return if And(a) then 42 else 1 fi;'),42n],
    [locals('val a=[1,2,3]; return a[a[0]];'),2n],
    [locals('let i=0; let s=0; while i<4 {let a=[i,2]; set a[1]=a[1]+i; set s <- s+a[1]; set i <- i+1;} return s;'),14n],
    [locals('let a=[42]; if false {set a[-1]=0;} return a[0];'),42n],
    [locals('let a=[2,3]; if true {let a=[a[1]]; set a[0]=9;} return a[0];'),2n],
    [unit('f(5)')+'fnc f(int n):int {let a=[n,1]; if n eq 0 {return 0;} let x=f(n-1); return x+a[0];}',15n],
    [locals('val a=['+Array.from({length:64},(_,i)=>i).join(',')+']; return a[63];'),63n],
    // atto-spec 9c197850877c3f259d896112f71b6bd01739c33e boolean-call-reductions-v1
    [`// Scalar-only target. Expected process exit 42.
// No Array storage, user shadowing, or explicit-import support is implied.
fnc scalar(bool a, bool b): bool {
  return Xor(a, b) && !And(a, b) && Or(a, b);
}
pub fnc main(): int {
  if !scalar(true, false) || !scalar(false, true) || scalar(true, true) || scalar(false, false) then return 1; fi
  if !And(true, true, true) || And(true, false, true) then return 2; fi
  if Or(false, false, false) || !Or(false, true, false) then return 3; fi
  if !Xor(true, true, true) || Xor(true, true) then return 4; fi
  return 42;
}
`,42n],
    [`// Literal-only Boolean packs. Expected process exit 42.
// This does not establish general Array<bool> allocation, borrowing or reuse.
pub fnc main(): int {
  if !Xor([true, false]) || And([true, false, true, true, true]) || !Or([true, false, true, false]) then return 1; fi
  if !And([]) || Or([]) || Xor([]) then return 2; fi
  if And([false]) || !And([true]) || Or([false]) || !Or([true]) || Xor([false]) || !Xor([true]) then return 3; fi
  if !Xor([true, true, true]) || Xor([true, true]) then return 4; fi
  return 42;
}
`,42n],
    [unit('if true || false && false then 42 else 0 fi'),42n],
    [unit('if !false && 2+3 eq 5 then 42 else 0 fi'),42n],
    [unit('if And(false,1/0 eq 0) || Or(true,1/0 eq 0) then 42 else 0 fi'),42n],
    [unit('if false && 1/0 eq 0 || true then 42 else 0 fi'),42n],
    [unit('1/2'),0n],[unit('-7/3'),-2n],[unit('7/-3'),-2n],
    [unit('-9 ashr 1'),-5n],[unit('-9223372036854775808 ashr 63'),-1n],
    [unit('9223372036854775807 ashr 0'),9223372036854775807n],
    [unit('if 24+8 ashr 1+1 ashr 1 eq 4 then 42 else 0 fi'),42n],
    [unit('if false then 2 ashr 64 else 42 fi'),42n],
    [unit('2+20/3*4'),26n],[unit('20/3/2'),3n],
    [unit('Integer.rem(-7,3)'),-1n],[unit('Integer.rem(7,-3)'),1n],
    [unit('Integer.rem(-9223372036854775808,-1)'),0n],
    [unit('if false then 1/0 else Integer.rem(18/2,5) fi'),4n],
    [unit('if true then 42 else Integer.rem(1,0) fi'),42n],
    [unit('down(63)+down(63)')+down,4032n],
    [unit('if odd(63) then 42 else 0 fi')+parity,42n],
    [unit('fib(10)')+'fnc fib(int n):int {if n<2 {return n;} return fib(n-1)+fib(n-2);}',55n],
    [unit('if false then down(64) else down(3) fi')+down,6n],
    [unit('fact(20)')+'fnc fact(int n):int {return if n<2 then 1 else n*fact(n-1) fi;}',2432902008176640000n],
    [locals('if false {return 1;} else {return 42;}'),42n],
    [locals('if true do ifnot false {return 42;} else {return 1;} else return 0; fi'),42n],
    [locals('while true {while true {return 42;}} return 9223372036854775807+1;'),42n],
    [locals('let x=0; while true {set x <- x+1; if x eq 4096 {return x;} continue;} return 0;'),4096n],
    [locals('if false {return 9223372036854775807+1;} return 7;'),7n],
    [unit('pick(4)+pick(5)')+'fnc pick(int x): int {if x>0 {return x; let y=9223372036854775807+1;} return 0;}',9n],
    [unit('if ok(0) then 42 else 0 fi')+'fnc ok(int x): bool {unless x eq 0 do return false; else return true; fi}',42n],
    [locals('let x=0; let y=0; while x<6 {set x <- x+1; set y <- y+x;} return y;'),21n],
    [locals('let x=0; while x<5 {set x <- x+1; set x <- x+1;} return x;'),6n],
    [locals('let i=0; let s=0; while i<3 {let j=0; while j<4 {set j <- j+1; if j eq 2 do continue; fi if j eq 4 {break;} set s <- s+j;} set i <- i+1;} return s;'),12n],
    [locals('let x=0; while true {set x <- x+1; if x eq 42 do break; fi continue; set x <- 1;} return x;'),42n],
    [locals('let x=5; ifnot false {let x=x+1; set x <- x+1;} else {set x <- 1;} return x;'),5n],
    [locals('let x=0; unless true do set x <- 5; else set x <- 7; fi return x;'),7n],
    [locals('let x=0; while x<4096 {set x <- x+1; continue;} return x;'),4096n],
    [locals('let x=0; while true {break; set x <- 9223372036854775807+1;} return x;'),0n],
    [locals('let x=0; while x<3 {const old=x; set x <- x+1; if old eq 1 {continue;}} return x;'),3n],
    [locals('let x=0; while x<2 {let y=0; while true {set y <- y+1; break;} set x <- x+y;} return x;'),2n],
    [locals('let x=0; if true {set x <- 42;} else {set x <- 9223372036854775807+1;} return x;'),42n],
    [locals('let x=0; while x < 42 { set x <- x+1; } return x;'),42n],
    [locals('let x=7; while false { set x <- 9223372036854775807+1; } return x;'),7n],
    [locals('let x=1; const old=x; while x<4 {set x <- x+1;} while x>2 {set x <- x-1;} return old+x;'),3n],
    [locals('let b=true; while b {set b <- false;} return if b then 0 else 42 fi;'),42n],
    [locals('let x=0; while if x<4 then true else false fi {set x <- if x<2 then x+2 else x+1 fi;} return x;'),4n],
    [locals('let x=0; while x<4096 {set x <- x+1;} return x;'),4096n],
    [locals('let x=0; while x<10 {set x <- step(x);} return x;')+'fnc step(int i):int{return i+2;}',10n],
    [unit('if 2+3*4 eq 14 then 42 else 0 fi'),42n],
    [unit('if -1 < 0 then if 5 >= 5 then 7 else 3 fi else 99 fi'),7n],
    [unit('if false then 1 else ifnot 3 > 4 then 8 else 9 fi fi'),8n],
    [unit('unless true then 3 else 5 fi'),5n],
    [unit('if 4<=5 then 9 else 9223372036854775807+1 fi'),9n],
    [unit('if 1 == 2 then boom(9223372036854775807) else 42 fi')+
        'fnc boom(int a): int {return a+1;}',42n],
    [unit('if true neq false then 5 else 11 fi'),5n],
    [locals('let bool b=false; set b <- 3>1; return if b then 7 else 4 fi;'),7n],
    [locals('const ok:bool=less(1,2); return choose(ok);')+
        'fnc less(int x,int y): bool {return x<y;} fnc choose(bool b): int {return if b then 42 else 0 fi;}',42n],
    [unit('if if false then false else true fi then 4 else 7 fi'),4n],
    [unit('1 + (if 2 eq 2 then 3 else 4 fi) * 5'),16n],
    [unit('if false then -9223372036854775808-1 else 0 fi'),0n],
    [locals('let x=10; const old=x; set x <- x+2; let x=x*2; return x+old;'),34n],
    [locals('@a=5; @ mut b=6; @mut c=7; return a+b+c;'),18n],
    [locals('int a=3; val b:int=4; const mut c as int=5; return a*b+c;'),17n],
    [locals('let mut int x=2; set x <- x*x; return x;'),4n],
    [locals('val mut n=42; return n;'),42n],
    [locals('let x=sub(8,3); let x=sub(x,1); return x;')+fn,4n],
    [readFileSync('tests/fixtures/calculate.atto'),42n],
    [unit('sub(9,sub(8,6))')+fn,7n],
    [unit('-(12-3)*+2'),-18n],
    [unit('20-5-4'),11n],
    ['pub fnc main(): int { const int x=7; const y=x+1; return x*y; }',56n],
    [unit('3037000499*3037000499'),3037000499n**2n],
    [unit('9223372036854775807-9223372036854775807'),0n]
];
// File-local modules: one flat dotted name, two body forms.
const one=' pub fnc one(): int { return 41; } ';
const modules=[];
for(const name of ['foo','foo.bar.baz','a.b.c.d.e.f.g.h']) for(const head of ['define ','define pub '])
    for(const text of [head+'module '+name+' as'+one+'end ',head+'module '+name+' {'+one+'} '])
        modules.push([text+unit(name+'.one()+1'),42n],[unit(name+'.one()+1')+text,42n]);
modules.push(
    ['define module foo {pub fnc bar():int {return 1;} pub fnc f():int {return 10;}} define module foo.bar as pub fnc f():int {return 100;} end '+
        'define module foo.bar.baz {pub fnc f():int {return 1000;}}'+unit('foo.bar()+foo.f()+foo.bar.f()+foo.bar.baz.f()'),1111n],
    ['define module foo.bar {fnc twice(int n):int {return n*2;} pub fnc run(int n):int {return twice(n)+foo.bar.one();} pub fnc one():int {return 2;}}'+unit('foo.bar.run(20)'),42n],
    ['fnc f():int {return 1;} define module a.b {pub fnc f():int {return 10;}} define module a.c {pub fnc f():int {return g();}} fnc g():int {return 100;}'+unit('f()+a.b.f()+a.c.f()'),111n],
    ['define module foo // x\n.bar {pub fnc one():int {return 42;}}'+unit('foo. // y\nbar.one()'),42n],
    ['define module foo.bar {pub fnc one():int {return 40;}} fnc other(int foo):int {return foo;}'+unit('foo.bar.one()+other(2)'),42n],
    [point+'define module foo.bar {pub fnc one():int {val Point p=Point{x:40,y:2}; return p.x+p.y;}}'+unit('foo.bar.one()'),42n],
    [sizes+'define module sizes.mine {pub fnc top(int n):int {return sizes.clamp_int(n,0,42);}}'+unit('sizes.mine.top(99)'),42n],
    ['define module foo {pub fnc all(bool a):int {return if And(a,true) then Integer.rem(85,43) else 0 fi;}}'+unit('foo.all(true)'),42n]
);
good.push(...modules,...regionCases);
for (let n=6n;n<=62n;n+=7n) {
    const k=1n<<n;
    for (const v of [k-1n,k,-k,-k-1n]) good.push([unit(String(v)),v]);
}
for (const v of [0n,-1n,9223372036854775807n,-9223372036854775808n]) good.push([unit(String(v)),v]);
function driverRun(mode,input,flags=[]) {
    return spawnSync(resolve(driver),[mode,...flags],{input,timeout:5000});
}
function signedLeb(v) {
    const bytes=[];
    for (;;) {
        const x=Number(v&127n);
        v>>=7n;
        if ((v===0n && x<64)||(v===-1n && x>=64)) return Buffer.from([...bytes,x]);
        bytes.push(x+128);
    }
}
// Only the test module exposes this internal function. The driver is run
// once. Arguments are read at execution time by a separate C caller.
function probe(ir) {
    const file=join(work,'probe.ll'), caller=join(work,'caller.c'), exe=join(work,'probe');
    writeFileSync(file,ir.replace('define i32 @main()', 'define i32 @os_entry()')+
        '\ndefine i64 @probe(i64 %a, i64 %b) {\n  %r = call i64 @f0(i64 1, i64 %a, i64 %b)\n  ret i64 %r\n}\n');
    writeFileSync(caller,`#include <stdlib.h>
#include <inttypes.h>
#include <stdio.h>
extern int64_t probe(int64_t,int64_t);
int main(int argc, char **argv) {
    if (argc!=3) return 1;
    printf("%" PRId64,probe(strtoll(argv[1],0,10),strtoll(argv[2],0,10)));
    return 0;
}`);
    const link=spawnSync(clang,['-O2',file,caller,'-o',exe],{timeout:15000});
    assert.equal(link.status,0,link.stderr.toString());
    for (const [a,b] of [[17n,-3n],[-500n,23n],[1n<<60n,2n],[-(1n<<62n),0n]]) {
        const r=spawnSync(exe,[String(a),String(b)],{timeout:5000});
        assert.equal(r.status,0);
        assert.equal(r.stdout.toString(),String((a+b)*2n));
    }
    for(const args of [['9223372036854775807','1'],['4611686018427387904','0']]) {
        const r=spawnSync(exe,args,{timeout:5000});
        assert.equal(r.signal,'SIGILL');
        assert.equal(r.stdout.length,0);
    }
    console.log('Runtime parameter probe passed: 4 values, 2 overflow traps');

    // The compile-time main exercises only the safe arm. Drive both paths
    // from the C caller, including an overflow that must remain lazy.
    const source='fnc choose(int a,int b): int {return if a < 0 then b else b+1 fi;}'+unit('choose(-1,0)');
    const compiled=driverRun('--program',source);
    assert.equal(compiled.status,0,compiled.stderr.toString());
    const moduleText=compiled.stdout.toString();
    assert.match(moduleText,/br i1 %take/);
    assert.match(moduleText,/phi i64/);
    writeFileSync(file,moduleText.replace('define i32 @main()', 'define i32 @os_entry()')+
        '\ndefine i64 @probe(i64 %a, i64 %b) {\n  %r = call i64 @f0(i64 1, i64 %a, i64 %b)\n  ret i64 %r\n}\n');
    for(const level of ['-O0','-O2']) {
        const build=spawnSync(clang,[level,file,caller,'-o',exe],{timeout:15000});
        assert.equal(build.status,0,build.stderr.toString());
        const max='9223372036854775807';
        for(const [a,b,want] of [['-1',max,max],['1','41','42'],['0','-2','-1']]) {
            const r=spawnSync(exe,[a,b],{timeout:5000});
            assert.equal(r.status,0);
            assert.equal(r.stdout.toString(),want);
        }
        assert.equal(spawnSync(exe,['0',max],{timeout:5000}).signal,'SIGILL');
    }
    console.log('Conditional runtime probe passed at -O0 and -O2');
    const loop=driverRun('--program','fnc count(int a,int b): int {let x=a; while x<b {set x <- x+1;} return x;}'+unit('count(1,2)'));
    assert.equal(loop.status,0,loop.stderr.toString());
    const wrapper=readFileSync(file,'utf8').split('define i64 @probe(')[1];
    writeFileSync(file,loop.stdout.toString().replace('define i32 @main()', 'define i32 @os_entry()')+
        '\ndefine i64 @probe('+wrapper);
    for(const level of ['-O0','-O2']) {
        const build=spawnSync(clang,[level,file,caller,'-o',exe],{timeout:15000});
        assert.equal(build.status,0,build.stderr.toString());
        for(const [a,b,want] of [['-2','9','9'],['42','0','42'],['0','4096','4096']]) {
            const r=spawnSync(exe,[a,b],{timeout:5000});
            assert.equal(r.status,0);
            assert.equal(r.stdout.toString(),want);
        }
        assert.equal(spawnSync(exe,['0','4097'],{timeout:5000}).signal,'SIGILL');
    }
    console.log('Loop runtime probe passed at -O0 and -O2');
    const nested=driverRun('--program',`fnc walk(int a,int b): int {
        let i=0; let sum=0;
        while i<a {
            set i <- i+1;
            if i eq 2 do continue; fi
            let j=0;
            while j<b {
                set j <- j+1;
                if j eq 2 {continue;}
                if j>4 {break;}
                set sum <- sum+i*j;
            }
        }
        return sum;
    }`+unit('walk(1,1)'));
    assert.equal(nested.status,0,nested.stderr.toString());
    writeFileSync(file,nested.stdout.toString().replace('define i32 @main()', 'define i32 @os_entry()')+
        '\ndefine i64 @probe('+wrapper);
    for(const level of ['-O0','-O2']) {
        const build=spawnSync(clang,[level,file,caller,'-o',exe],{timeout:15000});
        assert.equal(build.status,0,build.stderr.toString());
        for(const [a,b] of [[0,7],[3,0],[1,1],[3,2],[4,8],[17,5],[4096,1]]) {
            let want=0;
            for(let i=1;i<=a;i++) if(i!==2)
                for(let j=1;j<=Math.min(b,4);j++) if(j!==2) want+=i*j;
            const r=spawnSync(exe,[String(a),String(b)],{timeout:5000});
            assert.equal(r.status,0);
            assert.equal(r.stdout.toString(),String(want));
        }
        assert.equal(spawnSync(exe,['4097','0'],{timeout:5000}).signal,'SIGILL');
    }
    console.log('Nested transfer probe passed at -O0 and -O2');
    const early=driverRun('--program',`fnc search(int a,int b): int {
        let i=0;
        while i<a {
            set i <- i+1;
            let j=0;
            while j<b {
                set j <- j+1;
                if j eq i {return i*100+j; }
            }
        }
        if a<0 {return b;} else {return 0;}
    }`+unit('search(0,0)'));
    assert.equal(early.status,0,early.stderr.toString());
    writeFileSync(file,early.stdout.toString().replace('define i32 @main()', 'define i32 @os_entry()')+
        '\ndefine i64 @probe('+wrapper);
    for(const level of ['-O0','-O2']) {
        const build=spawnSync(clang,[level,file,caller,'-o',exe],{timeout:15000});
        assert.equal(build.status,0,build.stderr.toString());
        for(const [a,b,want] of [[-1,77,77],[0,7,0],[3,0,0],[4097,4097,101]]) {
            const r=spawnSync(exe,[String(a),String(b)],{timeout:5000});
            assert.equal(r.status,0);
            assert.equal(r.stdout.toString(),String(want));
        }
    }
    console.log('Early return probe passed at -O0 and -O2');
    // The wrapper enters f0 at depth one, just like a call from main.
    for(const mutual of [false,true]) {
        const step=name=>'if n eq 0 {return total;} return '+name+'(n-1,total+n);';
        const body='fnc descend(int n,int total):int {'+step(mutual?'other':'descend')+'}'+
            (mutual?'fnc other(int n,int total):int {'+step('descend')+'}':'');
        const recur=driverRun('--program',body+unit('descend(0,0)'));
        assert.equal(recur.status,0,recur.stderr.toString());
        writeFileSync(file,recur.stdout.toString().replace('define i32 @main()', 'define i32 @os_entry()')+
            '\ndefine i64 @probe('+wrapper);
        for(const level of ['-O0','-O2']) {
            const build=spawnSync(clang,[level,file,caller,'-o',exe],{timeout:15000});
            assert.equal(build.status,0,build.stderr.toString());
            for(const n of [0,1,16,62,63,64,65,-1]) {
                const r=spawnSync(exe,[String(n),'7'],{timeout:5000});
                if(n<0 || n>=64) assert.equal(r.signal,'SIGILL');
                else {
                    assert.equal(r.status,0);
                    assert.equal(r.stdout.toString(),String(7+n*(n+1)/2));
                }
            }
        }
    }
    console.log('Direct and mutual recursion probe passed at -O0 and -O2');
    for(const expr of ['a/b','Integer.rem(a,b)']) {
        const div=driverRun('--program','fnc calc(int a,int b):int {return '+expr+';}'+unit('calc(1,1)'));
        assert.equal(div.status,0,div.stderr.toString());
        writeFileSync(file,div.stdout.toString().replace('define i32 @main()', 'define i32 @os_entry()')+
            '\ndefine i64 @probe('+wrapper);
        const min=-(1n<<63n);
        for(const level of ['-O0','-O2']) {
            const build=spawnSync(clang,[level,file,caller,'-o',exe],{timeout:15000});
            assert.equal(build.status,0,build.stderr.toString());
            for(const a of [min,-7n,0n,7n,-min-1n]) for(const b of [min,-3n,-1n,0n,1n,3n]) {
                const r=spawnSync(exe,[String(a),String(b)],{timeout:5000});
                if(!b || (expr==='a/b' && a===min && b===-1n)) assert.equal(r.signal,'SIGILL');
                else {
                    assert.equal(r.status,0);
                    assert.equal(r.stdout.toString(),String(expr==='a/b'?a/b:a%b));
                }
            }
        }
    }
    console.log('Division and remainder probe passed at -O0 and -O2');
    for(const cond of ['a eq 0 or 1/b eq 1','not (a neq 0 and 1/b neq 1)','a eq 0 || 1/b eq 1','!(a neq 0 && 1/b neq 1)','Or(a eq 0,1/b eq 1)','!And(a neq 0,1/b neq 1)']) {
        const logic=driverRun('--program','fnc test(int a,int b):int {return if '+cond+' then 1 else 0 fi;}'+unit('test(0,0)'));
        assert.equal(logic.status,0,logic.stderr.toString());
        writeFileSync(file,logic.stdout.toString().replace('define i32 @main()', 'define i32 @os_entry()')+
            '\ndefine i64 @probe('+wrapper);
        for(const level of ['-O0','-O2']) {
            const build=spawnSync(clang,[level,file,caller,'-o',exe],{timeout:15000});
            assert.equal(build.status,0,build.stderr.toString());
            for(const [a,b,want] of [[0,0,1],[1,1,1],[1,2,0],[1,0,null]]) {
                const r=spawnSync(exe,[String(a),String(b)],{timeout:5000});
                if(want===null) assert.equal(r.signal,'SIGILL');
                else {assert.equal(r.status,0);assert.equal(r.stdout.toString(),String(want));}
            }
        }
    }
    console.log('Short-circuit probe passed at -O0 and -O2');
    const array=driverRun('--program','fnc index(int i,int v):int {let a=[10,20,30]; set a[i]=v; return a[0]+2*a[1]+3*a[2]+a[i];}'+unit('index(0,1)'));
    assert.equal(array.status,0,array.stderr.toString());
    writeFileSync(file,array.stdout.toString().replace('define i32 @main()', 'define i32 @os_entry()')+
        '\ndefine i64 @probe('+wrapper);
    for(const level of ['-O0','-O2']) {
        const build=spawnSync(clang,[level,file,caller,'-o',exe],{timeout:15000});
        assert.equal(build.status,0,build.stderr.toString());
        for(const i of [0,1,2,3,-1,9223372036854775807n,-9223372036854775808n]) {
            const r=spawnSync(exe,[String(i),'7'],{timeout:5000});
            if(i<0 || i>=3) assert.equal(r.signal,'SIGILL');
            else {
                const a=[10,20,30]; a[i]=7;
                assert.equal(r.status,0);
                assert.equal(r.stdout.toString(),String(a[0]+2*a[1]+3*a[2]+a[i]));
            }
        }
    }
    console.log('Array probe passed at -O0 and -O2');
    const streamCases=[...samples,...errors,
            [' '.repeat(65534)+'42',42n],['1+'.repeat(32767)+'1 ',32768n],
            ['0'.repeat(65535)+'7',7n],[' '.repeat(65535)+'x',-65536n],
            [' '.repeat(65536),-65537n],['1+'.repeat(2048),-4097n]];
    for(const [program,cases] of [[arenaParser,arenaCases],[parser,streamCases]]) {
        const parsed=driverRun('--library',program+readByte);
        assert.equal(parsed.status,0,parsed.stderr.toString());
        writeFileSync(file,parsed.stdout);
        writeFileSync(caller,`#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
extern int64_t atto_parse_digits__s_i(const unsigned char *,int64_t);
extern int64_t atto_read__si_i(const unsigned char *,int64_t,int64_t);
    int main(int argc,char **argv) {
        unsigned char data[65536];
        size_t n=fread(data,1,sizeof data,stdin);
        if(ferror(stdin)) return 1;
        printf("%" PRId64,argc==2?atto_read__si_i(data,n,strtoll(argv[1],0,10)):atto_parse_digits__s_i(data,n));
        return 0;
    }`);
        for(const level of ['-O0','-O2']) {
            const build=spawnSync(clang,[level,file,caller,'-o',exe],{timeout:15000});
            assert.equal(build.status,0,build.stderr.toString());
            for(const i of [-1,0,1,2,3,9223372036854775807n]) {
                const r=spawnSync(exe,[String(i)],{input:Buffer.from([0,128,255]),timeout:5000});
                if(i<0 || i>=3) assert.equal(r.signal,'SIGILL');
                else {assert.equal(r.status,0);assert.equal(r.stdout.toString(),String([0,128,255][i]));}
            }
            for(const [source,want] of [...cases,[Buffer.from([49,255]),-2n]]) {
                const result=spawnSync(exe,[],{input:source,timeout:5000});
                assert.equal(result.status,0,String(source));
                assert.equal(result.stdout.toString(),String(want),String(source));
            }
        }
    }
    console.log('Atto span parser probe passed at -O0 and -O2',samples.size,errors.size);





}
// Compare an Atto-authored parser against the Stage 0 Pratt parser and
// independently generated expectations. Division is outside this subset.
for(const [source,want] of arenaCases) {
    const guest=driverRun('--sleb',arenaParser+unit(parserCall(source)));
    assert.equal(guest.status,0,guest.stderr.toString());
    assert.deepEqual(guest.stdout,signedLeb(want),source);
}
for(const [source,want] of [...samples,...errors]) {
    const guest=driverRun('--sleb',parser+unit(parserCall(source)));
    assert.equal(guest.status,0,guest.stderr.toString());
    assert.deepEqual(guest.stdout,signedLeb(want),source);
    if(samples.has(source)) {
        const reference=driverRun('--sleb',unit(source));
        assert.equal(reference.status,0,reference.stderr.toString());
        assert.deepEqual(guest.stdout,reference.stdout,source);
    }
}
const work=mkdtempSync(join(tmpdir(),'atto-program-'));
try {
    checkLibrary(driver,clang,work);
    checkScan(driver,clang,work);
    checkRegions(driverRun,clang,work);
    checkScalarIR(driverRun,clang,work,unit,signedLeb);
    for (const [input,v,flags] of good) {
        const p=driverRun('--program',input,flags);
        assert.equal(p.status,0,String(input)+': '+p.stderr);
        if(String(input).includes('val mut n')) {
            const pos=String(input).indexOf('mut');
            assert.deepEqual(JSON.parse(p.stderr),{warning:'redundant_mut',start:pos,end:pos+3});
        } else assert.equal(p.stderr.length,0);
        const ir=p.stdout.toString();
        assert.match(ir,/define internal i64 @f0\(/);
        assert.match(ir,/define i64 @atto_entry\(\) \{\n  %r = call i64 @f[0-9]+\(i64 0\)/);
        if (Buffer.isBuffer(input)) {
            assert.match(ir,/define internal i64 @f0\(i64 %call_depth, i64 %v0, i64 %v1\)/);
            assert.match(ir,/call i64 @f0\(i64 %child_depth, i64 %v[0-9]+, i64 %v[0-9]+\)/);
        }
        const leb=driverRun('--sleb',input,flags);
        assert.equal(leb.status,0,leb.stderr.toString());
        assert.deepEqual(leb.stdout,signedLeb(v));
        if (clang) {
            const exe=join(work,'linked');
            const link=spawnSync(clang,['-x','ir','-','-o',exe],{input:p.stdout,timeout:15000});
            assert.equal(link.status,0,link.stderr.toString());
            assert.equal(spawnSync(exe,[],{timeout:5000}).status,Number(v&255n));
            // Invoke the full-width entry as well as the OS entry. The second
            // build checks all bits under optimization, including INT64_MIN.
            const checked=ir.replace('define i32 @main()', 'define i32 @os_entry()')+
                '\ndefine i32 @main() {\n  %r = call i64 @atto_entry()\n  %bad = icmp ne i64 %r, '+v+
                '\n  %status = zext i1 %bad to i32\n  ret i32 %status\n}\n';
            const opt=spawnSync(clang,['-O2','-x','ir','-','-o',exe],{input:checked,timeout:15000});
            assert.equal(opt.status,0,opt.stderr.toString());
            assert.equal(spawnSync(exe,[],{timeout:5000}).status,0);
            if (Buffer.isBuffer(input)) probe(ir);

        }
    }
} finally {rmSync(work,{recursive:true,force:true});}
for(const [profile,src,code] of [
    ['core','import module f from "atto.std/fs";',-64],
    ['core','import module f from std.fs;',-64],
    ['std','import module f from "std.fs";',-65],
    ['std','import module b from alloc.byte_region;',-63],
    ['std','import module f from "atto.std/fs";',-65],
    ['std','import module b from "atto.alloc/byte_region";',-63],
    ['std','import module actors from "atto.runtime.actor";',-66]
]) {
    const result=spawnSync(driver,['--program','--profile='+profile],{input:src+unit('0')});
    assert.equal(result.status,1);
    assert.equal(result.stdout.length,0);
    assert.equal(JSON.parse(result.stderr).code,code);
}
// Test each upstream rejection at the boundary it names. An unused import
// must be diagnosed before the missing main, in both output modes.
const profiles={
    'reject-alloc-to-std.atto':['--profile=alloc','--allocator-provider=bounded-arena'],
    'reject-core-to-alloc.atto':['--profile=core'],
    'reject-core-to-std.atto':['--profile=core'],
    'reject-std-to-actor.atto':['--profile=std']
};
assert.deepEqual(contracts.reject.map(c=>c.path.split('/').pop()).sort(),Object.keys(profiles).sort());
for(const c of contracts.reject) for(const mode of ['--program','--sleb']) {
    const bytes=Buffer.from(c.source);
    assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),c.git_blob_sha1);
    const p=driverRun(mode,bytes,profiles[c.path.split('/').pop()]);
    assert.equal(p.status,1,c.path);
    assert.equal(p.stdout.length,0);
    const d=JSON.parse(p.stderr);
    assert.equal(d.code,c.code,c.path);
    assert(d.start>=0 && d.start<d.end && d.end<=bytes.length,c.path);
}
console.log('Profile-bound import denials',2*contracts.reject.length);
// Preserve pinned source bytes while identifying the actual unsupported
// operator in this historical fixture. The typed XOR itself is legal.
const historical=contracts.scalar.find(c=>c.id==='removed-double-caret').source;
for(const mode of ['--program','--compile','--sleb']) {
    const r=driverRun(mode,historical);
    assert.equal(r.status,1);
    assert.equal(r.stdout.length,0);
    const start=historical.indexOf('?');
    assert.deepEqual(JSON.parse(r.stderr),{code:-1,start,end:start+1});
}
const bad=[
    [unit('12 xor 10'),-58],[unit('false ^^ 1'),-58],[unit('1 ^^ true'),-58],
    [unit('if false and 42 then 1 else 0 fi'),-58],
    [unit('if true or 1 then 1 else 0 fi'),-58],
    [unit('if true ^^ (1/0 eq 0) then 1 else 0 fi'),-60],
    [unit('if false xor (1/0 eq 0) then 1 else 0 fi'),-60],
    [unit('if 1 XOR 1 then 1 else 0 fi'),-40],
    [unit('not 1'),-58],[unit('1 ^ 1'),-1],
    ...['and','or','xor'].map(word=>[locals('val '+word+'=1;return 2;'),-40]),
    [unit('0 ashr -1'),-68],[unit('1 ashr 64'),-68],[unit('1 ashr 9223372036854775807'),-68],
    [unit('true ashr 0'),-58],[unit('0 ashr false'),-58],
    [unit('9223372036854775808'),-52],[unit('-9223372036854775809'),-52],
    ['pub fnc main():int {if true; then return 42; fi return 0;}',-40],
    [arena+unit("1"),-63],[water+unit("1"),-64],
    [locals('int x=7; x=8; return x;'),-40],
    [locals('const int x=7; x=8; return x;'),-40],
    ...contracts.scalar.filter(c=>c.kind==='negative').map(c=>[c.source,c.id.includes('overflow')?-52:c.diagnostic_family==='immutable-binding'?-57:-1]),
    [sizes+unit('clamp_int(0,1,2)'),-53],
    [sizes+unit('sizes.byte_u8_valid(1)'),-53],
    [sizes+sizes+unit('1'),-51],
    ['import module a from "atto.core/../std/fs";'+unit('1'),-62],
    ['import module a from pkg "core.size_math";'+unit('1'),-62],
    ['import module a from pkg core.size_math;'+unit('1'),-62],
    ['import module a from core.nope;'+unit('1'),-62],
    ['import module a from core.size_math.atto;'+unit('1'),-62],
    ['import module a from size_math;'+unit('1'),-62],
    [sizes+'import module again from core.size_math;'+unit('1'),-51],
    ['import module a from "ores.core/size_math";'+unit('1'),-62],
    [locals('let x=0; while false do set x <- 2; return 0;'),-40],
    [readByte+unit('read([],0)'),-61],
    [readByte+unit('read([1],-1)'),-61],
    [readByte+unit('read([1],1)'),-61],
    [readByte+unit('read([256],0)'),-58],
    [readByte+unit('read(1,0)'),-58],
    [unit('scalar([1])')+'fnc scalar(int x):int {return x;}',-58],
    [unit('mutate([1])')+'fnc mutate(Array<byte> x):int {set x[0]=1; return 0;}',-57],
    [unit('escape([1])')+'fnc escape(Array<byte> x):int {return x;}',-58],
    [unit('wrong([1])')+'fnc wrong(Array<byte> x):int {return x[false];}',-58],
    [locals(sixArrays+'let tail=[0,1,2,3,4,5,6,7]; return 0;'),-50],
    [parser+unit(parserCall('9'.repeat(1025))),-52],
    [parser+unit(parserCall('9223372036854775808')),-52],
    [parser+unit(parserCall('9223372036854775807+1')),-52],
    [point+locals('val Point p=Point{x:1}; return 0;'),-58],
    [point+locals('val Point p=Point{x:1,x:2}; return 0;'),-51],
    [point+locals('val Point p=Point{x:1,z:2}; return 0;'),-53],
    [point+locals('val Point p=Point{y:true,x:1}; return 0;'),-58],
    [point+locals('val Point p=Point{x:1,y:2}; return p;'),-58],
    [point+locals('val Point p=Point{x:1,y:2}; return p.z;'),-53],
    [point+locals('val Point p=Point{y:1/0,x:9223372036854775807+1}; return 0;'),-60],
    [point+'define struct Other as int x; int y; end '+locals('val Point p=Other{x:1,y:2}; return 0;'),-58],
    ['define struct Bad as int x; bool x; end '+unit('0'),-51],
    [locals('let a=[1]; return a[-1];'),-61],
    [locals('let a=[1]; set a[1]=2; return 0;'),-61],
    [locals('let a=[1]; return a[true];'),-58],
    [locals('let a=[1]; if false {set a[0]=true;} return 0;'),-58],
    [locals('val a=[1]; set a[0]=2; return 0;'),-57],
    [locals('let a=[1,true]; return 0;'),-58],
    [locals('let a=[1]; return a;'),-58],
    [locals('let a=[1]; set a <- 1; return 1;'),-58],
    [locals('let a=[1]; return if And(a) then 1 else 0 fi;'),-58],
    [locals('let Array<bool> a=[1]; return 0;'),-58],
    [locals('let a=[]; return 0;'),-58],
    [locals('let a=['+Array(65).fill(0).join(',')+']; return 0;'),-50],
    [unit('if Xor(true,1/0 eq 0) then 1 else 0 fi'),-60],
    [unit('if true && 1/0 eq 0 then 1 else 0 fi'),-60],
    [unit('if false || 1/0 eq 0 then 1 else 0 fi'),-60],
    [unit('if !1 then 1 else 0 fi'),-58],
    [unit('if false && 1 then 1 else 0 fi'),-58],
    [unit('if true || missing() then 1 else 0 fi'),-53],
    [unit('if true | false then 1 else 0 fi'),-40],
    ...['And','Or','Xor'].flatMap(name=>['','true','1,1','false,1','[true,1]','[[true]]'].map(args=>
        [unit('if '+name+'('+args+') then 1 else 0 fi'),args===''||args==='true'?-54:-58])),
    [unit('1/0'),-60],[unit('Integer.rem(1,0)'),-60],
    [unit('-9223372036854775808/-1'),-52],
    [unit('true/1'),-58],[unit('Integer.rem(false,1)'),-58],
    [unit('Integer.rem(1)'),-40],[unit('Integer.rem(1,2,3)'),-40],
    [unit('Integer.other(1,2)'),-53],[unit('X.rem(1,2)'),-53],
    [locals('let Integer=1; return Integer.rem(1,2);'),-53],
    [unit('down(64)')+down,-55],
    [unit('if odd(64) then 1 else 0 fi')+parity,-55],
    [unit('a()')+'fnc a():int {return b();} fnc b():int {return a();}',-55],
    [unit('fact(21)')+'fnc fact(int n):int {return if n<2 then 1 else n*fact(n-1) fi;}',-52],
    [unit('0')+'fnc unused(int n):int {return unused(true);}',-58],
    [locals('if false {return true;} return 0;'),-58],
    [locals('if true {return 1; return false;} return 0;'),-58],
    [unit('1')+'fnc unused():bool {while false {return 1;} return false;}',-58],
    [locals('if true {return 1;}'),-40],
    [locals('while true {return 1;}'),-40],
    [locals('if true {return 9223372036854775807+1;} return 0;'),-52],
    [locals('break; return 1;'),-59],[locals('if true do continue; fi return 0;'),-59],
    [locals('while true {continue;} return 0;'),-50],
    [locals('while false {let x=1;} return x;'),-53],
    [locals('let x=1; if false {set x <- false;} return x;'),-58],
    [locals('if true {const a=3;} else {const b=a;} return 0;'),-53],
    [locals('while true {break; set missing <- 0;} return 0;'),-57],
    [locals('if 3 { } return 0;'),-58],
    [locals('while false {'.repeat(33)+'}'.repeat(33)+'return 1;'),-50],
    [locals('let x=0; while x<4097 {set x <- x+1;} return x;'),-50],
    [locals('let x=0; while true {set x <- x;} return x;'),-50],
    [locals('let x=0; while x {set x <- 1;} return x;'),-58],
    [locals('let x=0; while false {set x <- true;} return x;'),-58],
    [locals('val x=0; while false {set x <- 1;} return x;'),-57],
    [locals('let x=0; while true {set x <- 1;set x <- 2;} return x;'),-50],
    [locals('let x=9223372036854775807; while true {set x <- x+1;} return x;'),-52],
    [unit('if 1 then 2 else 3 fi'),-58],
    [unit('if true then 2 else false fi'),-58],
    [unit('if true then 2 else missing() fi'),-53],
    [unit('if false then true+1 else 2 fi'),-58],
    [unit('if false then 1 else 9223372036854775807+1 fi'),-52],
    [unit('if true then 2 fi'),-40],
    [unit('if true then 2 else 3'),-40],
    [unit('if 1 = 2 then 2 else 3 fi'),-40],
    [unit('if true < false then 3 else 4 fi'),-58],
    [unit('if 1 eq true then 3 else 4 fi'),-58],
    [unit('+true'),-58],[unit('false'),-58],
    [unit('1')+'fnc unused(): bool {return 3;}',-58],
    [unit('f(1)')+'fnc f(bool flag):int {return 0;}',-58],
    [locals('let b=true; set b <- 0; return 4;'),-58],
    ...['const','const mut','val','@','@mut','int'].map(k=>[locals(k+' x=1; set x <- 2; return x;'),-57]),
    [locals('set missing <- 3; return 0;'),-57],
    [locals('let x=1; set x=2; return x;'),-40],
    [locals('let x=1; set x = 2; return x;'),-40],
    [locals('let x=1; set x < -2; return x;'),-40],
    [locals('let x=1; while false {x=x+1;} return x;'),-40],
    ['fnc unused(): int {let x=1; set x=2; return x;}'+unit('0'),-40],
    [locals('let x=1; x=2; return x;'),-40],
    [locals('val x=1; let x=2; return x;'),-51],
    [locals('let x=1; const x=2; return x;'),-51],
    [locals('let x=x+1; return x;'),-53],
    [locals('let x=1; set x <- 9223372036854775807+1; return 0;'),-52],
    [locals('const x: bool=1; return x;'),-58],
    [locals('let x=1; '+'let x=x+1; '.repeat(64)+'return x;'),-50],
    [unit('9223372036854775808'),-52],[unit('9223372036854775807+1'),-52],
    [unit('-9223372036854775808-1'),-52],[unit('3037000500*3037000500'),-52],
    [unit('-(-9223372036854775808)'),-52],[unit('1 2'),-40],
    [unit('sub(1)')+fn,-54],[unit('unknown()'),-53],
    [unit('x'),-53],[unit('1')+unit('2'),-51],[unit('1')+'x',-40],
    [unit('(1+2'),-40],[unit('1+'),-40],[unit('1%2'),-1],
    [unit('('.repeat(98)+'1'+')'.repeat(98)),-50],
    ['pub fnc main(): int { const x=x; return x; }',-53],
    ['pub fnc main(): int { const x=1; const x=2; return x; }',-51],
    ['pub fnc main(int x): int {return x;}',-54],
    [unit('spin()')+'fnc spin(): int {return spin();}',-55],
    [unit('1')+'fnc unused(): int {return missing();}',-53],
    [unit('1').padEnd(65537),-21]
];
for(const [input,want] of bad) for(const mode of ['--program','--sleb']) {
    const p=driverRun(mode,input);
    assert.equal(p.status,1,input.slice(0,90));
    assert.equal(p.stdout.length,0);
    const d=JSON.parse(p.stderr);
    assert.equal(d.code,want,input.slice(0,90));
    assert(d.start>=0 && d.start<=d.end && d.end<=input.length);
}
// Each rejected module program names its code and the text where the error starts.
const foobar='define module foo.bar {fnc hidden():int {return 1;} pub fnc one():int {return 1;}}';
for(const [input,want,marker] of [
    [foobar+unit('foo.bar.hidden()'),-53,'hidden()'],
    [foobar+unit('foo.bar.missing()'),-53,'missing()'],
    [foobar+unit('foo.one()'),-53,'one()'],
    [foobar+unit('bar.one()'),-53,'one()'],
    [foobar+unit('one()'),-53,'one()'],
    [foobar+unit('foo.bar.one(1)'),-54,'one(1)'],
    [foobar+unit('1')+'fnc other(int foo):int {return foo.bar.one()+foo;}',-67,'foo.bar.one()'],
    [foobar+locals('let x=foo.bar.one(); let foo=1; return x+foo;'),-67,'foo.bar.one()'],
    [locals('let foo=1; return foo.bar.one();'),-53,'one()'],
    [foobar+'define module foo.bar {}'+unit('1'),-51,'foo.bar {}'],
    ['define module foo {pub fnc a():int {return 1;} fnc a():int {return 2;}}'+unit('1'),-51,'a():int {return 2'],
    ['define module Integer {}'+unit('1'),-51,'Integer'],
    [sizes+'define module sizes {}'+unit('1'),-51,'sizes {}'],
    ['define module a.b.c.d.e.f.g.h.i {}'+unit('1'),-50,'a.b.c'],
    ['define module foo.end {}'+unit('1'),-40,'end {'],
    ['define module class {}'+unit('1'),-40,'class'],
    ['define module trait.foo {}'+unit('1'),-40,'trait'],
    ['define module foo.unless {}'+unit('1'),-40,'unless'],
    ['define module foo. {}'+unit('1'),-40,'{}'],
    ['define module foo {pub fnc a():int {return 1;} end '+unit('1'),-40,'end '],
    ['define module foo as pub fnc a():int {return 1;} } '+unit('1'),-40,'} pub fnc main'],
    ['define module foo {pub fnc main():int {return 1;}}',-40,'main'],
    ['define module foo {define module bar {}}'+unit('1'),-40,'define module bar'],
    [unit('1')+'define struct Point as int x; end ',-40,'define struct'],
    ['define pub struct Point as int x; end '+unit('1'),-40,'struct'],
    [Array.from({length:65},(_,i)=>'define module m.x'+'abcdefghi'[i>>3]+'abcdefgh'[i&7]+' {}').join(' ')+unit('1'),-50,'m.xia']
]) {
    const p=driverRun('--program',input);
    assert.equal(p.status,1,input.slice(0,120));
    assert.equal(p.stdout.length,0);
    const d=JSON.parse(p.stderr);
    assert.equal(d.code,want,input.slice(0,120));
    assert.equal(d.start,input.lastIndexOf(marker),input.slice(0,120));
}
console.log({programs:good.length,denials:bad.length*2,nativeLink:!!clang});
