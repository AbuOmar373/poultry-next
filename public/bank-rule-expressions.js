// Only arithmetic and the transaction_amount variable are available. Keeping
// an exact fraction until the last step avoids rounding half a minor unit down.
export function formulaAmount(source, amount, digits) {
  if (typeof source!=='string' || source.length>120 || !Number.isSafeInteger(amount) || amount<0 ||
      !Number.isInteger(digits) || digits<0 || digits>3) return null;
  const tokens=source.match(/transaction_amount|\d+(?:\.\d+)?|\S/g) ?? [];
  const scale=10n**BigInt(digits);
  const limit=10n**90n;
  let i=0;
  function check(n,d) {
    if (!d || n>limit || n< -limit || d>limit || d< -limit) throw RangeError();
    return d<0n ? [-n,-d] : [n,d];
  }
  function primary() {
    const value=tokens[i++];
    if (value==='(') {
      const n=expression(1);
      if (tokens[i++]!==')') throw SyntaxError();
      return n;
    }
    if (value==='transaction_amount') return [BigInt(amount),scale];
    if (value==='-' || value==='+') {
      const [n,d]=expression(3);
      return [value==='-'?-n:n,d];
    }
    if (!/^\d+(?:\.\d+)?$/.test(value)) throw SyntaxError();
    return check(BigInt(value.replace('.','')),10n**BigInt(value.split('.')[1]?.length ?? 0));
  }
  const levels={'+':1,'-':1,'*':2,'/':2,'%':2,'^':3};
  function expression(min) {
    let [n,d]=primary();
    while (levels[tokens[i]]>=min) {
      const op=tokens[i++];
      const [a,b]=expression(levels[op]+(op==='^'?0:1));
      if (op==='+') [n,d]=check(n*b+a*d,d*b);
      if (op==='-') [n,d]=check(n*b-a*d,d*b);
      if (op==='*') [n,d]=check(n*a,d*b);
      if (op==='/') [n,d]=check(n*b,d*a);
      if (op==='%') [n,d]=check(n*b%(d*a),d*b);
      if (op==='^') {
        if (a%b || a/b>12n || a/b< -12n) throw RangeError();
        const k=a/b;
        [n,d]=k<0n?check(d**(-k),n**(-k)):check(n**k,d**k);
      }
    }
    return [n,d];
  }
  try {
    const [n,d]=expression(1);
    if (n<0n || i!==tokens.length) return null;
    const value=Number((n*scale+d/2n)/d);
    return Number.isSafeInteger(value)?value:null;
  } catch {
    return null;
  }
}

// Match regular expressions with a bounded state machine. A farm's saved
// expression must never block another user with exponential backtracking.
// Native RegExp only receives one character class, escape or atom at a time.
export function descriptionPattern(pattern) {
  if (!pattern || typeof pattern!=='string' || pattern.length>120) return null;
  const input=Array.from(pattern);
  let pos=0, states=0;
  function state(test) {
    if (++states>160) throw RangeError();
    return {test,next:[]};
  }
  function atom() {
    let c=input[pos++];
    if (c==='(') {
      if (input[pos]==='?' && input[pos+1]===':') pos+=2;
      const group=alternatives();
      if (input[pos++]!==')') throw SyntaxError();
      return group;
    }
    if (c==='^' || c==='$') {
      const start=state(c);
      return {start,end:start};
    }
    if (c==='[') {
      while (pos<input.length) {
        const ch=input[pos++];
        c+=ch;
        if (ch==='\\') c+=input[pos++];
        else if (ch===']') break;
      }
    } else if (c==='\\') {
      if (pos===input.length || /[\dbB]/.test(input[pos])) throw SyntaxError();
      c+=input[pos++];
    }
    const start=state(new RegExp(c,'iu'));
    return {start,end:start};
  }
  function branch() {
    const start=state();
    let end=start;
    while (pos<input.length && input[pos]!==')' && input[pos]!=='|') {
      const term=atom();
      end.next.push(term.start);
      const repeat=input[pos];
      if (['?','+','*'].includes(repeat)) {
        if (typeof term.start.test==='string') throw SyntaxError();
        pos++;
        const after=state();
        if (repeat!=='+') end.next.push(after);
        if (repeat!=='?') term.end.next.push(term.start);
        term.end.next.push(after);
        end=after;
      } else if (repeat==='{') {
        const size=input.slice(pos).join('').match(/^\{(\d{1,2})(?:,(\d{1,2}))?\}/);
        if (!size || !(term.start.test instanceof RegExp)) throw SyntaxError();
        pos+=size[0].length;
        const min=Number(size[1]), max=Number(size[2] ?? size[1]);
        if (max<min || !max) throw SyntaxError();
        const after=state();
        if (!min) end.next.push(after);
        end=term.end;
        for (let n=1;n<max;n++) {
          if (n>=min) end.next.push(after);
          const next=state(term.start.test);
          end.next.push(next);
          end=next;
        }
        end.next.push(after);
        end=after;
      } else end=term.end;
    }
    if (end===start) throw SyntaxError();
    return {start,end};
  }
  function alternatives() {
    const start=state(),end=state();
    do {
      const seq=branch();
      start.next.push(seq.start);
      seq.end.next.push(end);
      if (input[pos]!=='|') break;
      pos++;
    } while (true);
    return {start,end};
  }
  try {
    const {start,end}=alternatives();
    if (pos!==input.length) return null;
    return value=>{
      const chars=Array.from(value);
      let active=new Set();
      for (let i=0;i<=chars.length;i++) {
        active.add(start);
        const next=new Set();
        for (const node of active) {
          if (node===end) return true;
          if (node.test instanceof RegExp) {
            if (i<chars.length && node.test.test(chars[i])) for (const item of node.next) next.add(item);
          } else if (!node.test || (node.test==='^'?i===0:i===chars.length)) {
            for (const item of node.next) active.add(item);
          }
        }
        active=next;
      }
      return false;
    };
  } catch {
    return null;
  }
}
