// Inspection formulas use a small expression language, never JavaScript.
// Both the live editor and the server parse and evaluate the same rules.
const invalid=()=>{throw new RangeError('Invalid inspection criterion');};

export function readingNumber(raw) {
  if (!['string','number'].includes(typeof raw)) invalid();
  const value=String(raw).trim().replace(/[٠-٩۰-۹]/g,d=>String(d.charCodeAt(0)&15)).replace('٫','.');
  if (!/^-?(?:\d{1,9}(?:\.\d{1,6})?|\.\d{1,6})$/.test(value)) invalid();
  return Number(value);
}

export function inspectionFormula(source) {
  if (typeof source!=='string' || !source.length || source.length>300) invalid();
  const expr=source.trim();
  const lex=/\s*(reading_(?:10|[1-9]|value)\b|mean\b|(?:and|or|not|in)\b|(?:\d{1,9}(?:\.\d{1,6})?|\.\d{1,6})|'[^'\n]*'|"[^"\n]*"|<=|>=|==|!=|[-+*/<>,()])/y;
  const tokens=[];
  while (lex.lastIndex<expr.length) {
    const match=lex.exec(expr);
    if (!match || tokens.length>=100) invalid();
    tokens.push(match[1]);
  }
  const text=tokens.includes('reading_value');
  const numeric=tokens.some(t=>t==='mean' || /^reading_\d+$/.test(t));
  if (text===numeric) invalid(); // Require exactly one type of reading.
  const comparisons=['==','!=','<=','>=','<','>'];
  let cursor=0;
  function take(word) {
    if (tokens[cursor]!==word) return false;
    cursor++;
    return true;
  }
  const expect=word=>{if (!take(word)) invalid();};
  const quoted=()=>{
    const value=tokens[cursor++];
    if (!value || !['"',"'"].includes(value[0])) invalid();
    return value.slice(1,-1);
  };
  const compare=(a,b,op)=>{
    if (op==='==') return a===b;
    if (op==='!=') return a!==b;
    if (op==='<') return a<b;
    if (op==='<=') return a<=b;
    if (op==='>') return a>b;
    if (op==='>=') return a>=b;
    invalid();
  };
  function qualitative() {
    expect('reading_value');
    if (['==','!='].includes(tokens[cursor])) {
      const op=tokens[cursor++],expected=quoted();
      return data=>compare(data.value,expected,op);
    }
    const negative=take('not');
    expect('in');
    expect('(');
    const choices=new Set([quoted()]);
    while (take(',')) choices.add(quoted());
    expect(')');
    return data=>choices.has(data.value)!==negative;
  }
  function atom() {
    if (take('(')) {
      const nested=arithmetic();
      expect(')');
      return nested;
    }
    if (take('-')) {
      const right=atom();
      return data=>-right(data);
    }
    if (take('mean')) return data=>data.mean;
    const token=tokens[cursor++];
    if (/^reading_\d+$/.test(token)) {
      const index=Number(token.slice(8))-1;
      return data=>data.samples[index] ?? 0;
    }
    const value=readingNumber(token);
    return ()=>value;
  }
  function arithmetic(nested=false) {
    const next=()=>nested?atom():arithmetic(true);
    let result=next();
    while ((nested?['*','/']:['+','-']).includes(tokens[cursor])) {
      const op=tokens[cursor++],left=result,right=next();
      result=data=>{
        const a=left(data),b=right(data);
        const n=op==='+'?a+b:op==='-'?a-b:op==='*'?a*b:a/b;
        return Number.isFinite(n)?n:invalid();
      };
    }
    return result;
  }
  // A group containing a comparison is a condition. A group of numbers
  // and arithmetic operators is a term, e.g. (reading_1 + reading_2) / 2.
  function conditionGroup() {
    if (tokens[cursor]!=='(') return false;
    let depth=0;
    for (let i=cursor;i<tokens.length;i++) {
      if (comparisons.includes(tokens[i]) || tokens[i]==='in') return true;
      if (tokens[i]==='(') depth++;
      if (tokens[i]===')' && --depth===0) return false;
    }
    invalid();
  }
  function condition() {
    if (take('not')) {
      const nested=condition();
      return data=>!nested(data);
    }
    if (conditionGroup()) {
      expect('(');
      const group=disjunction();
      expect(')');
      return group;
    }
    if (text) return qualitative();
    const terms=[arithmetic()],ops=[];
    while (comparisons.includes(tokens[cursor])) {
      ops.push(tokens[cursor++]);
      terms.push(arithmetic());
    }
    if (!ops.length) invalid();
    return data=>ops.every((op,i)=>compare(terms[i](data),terms[i+1](data),op));
  }
  function conjunction() {
    const terms=[condition()];
    while (take('and')) terms.push(condition());
    return data=>terms.every(match=>match(data));
  }
  function disjunction() {
    const terms=[conjunction()];
    while (take('or')) terms.push(conjunction());
    return data=>terms.some(match=>match(data));
  }
  const evaluate=disjunction();
  if (cursor!==tokens.length) invalid();
  return {text,evaluate};
}

export function qualityDecision(criterion,values,decision) {
  const formula=criterion.formula && inspectionFormula(criterion.formula);
  const textual=!!(criterion.expected || criterion.manual || formula?.text);
  if (!Array.isArray(values) || !values.length || values.length>(textual?1:10)) invalid();
  const samples=Array.from(values,raw=>{
    if (!textual) return readingNumber(raw);
    if (typeof raw!=='string' || !raw.trim() || raw.length>160) invalid();
    return raw.trim();
  });
  if (criterion.manual) {
    if (!['accepted','rejected'].includes(decision)) invalid();
    return {samples,accepted:decision==='accepted'};
  }
  // Sum millionths first so that e.g. the mean of 0.1 and 0.2 equals 0.15.
  const mean=textual?undefined:samples.reduce((sum,n)=>sum+Math.round(n*1e6),0)/(1e6*samples.length);
  const accepted=formula?formula.evaluate({samples,mean,value:samples[0]}):
    textual?samples[0]===criterion.expected:samples.every(n=>n>=criterion.min && n<=criterion.max);
  return {samples,accepted,...(!textual && {mean})};
}

export function qualityValues(criterion,reading) {
  const text=criterion.expected || criterion.manual || (criterion.formula && inspectionFormula(criterion.formula).text);
  return text?[reading]:reading.split(/[,،]/).map(v=>v.trim());
}
