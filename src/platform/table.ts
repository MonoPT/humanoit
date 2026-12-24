import {parse,type Expression,type Literal,type Node,type Super} from 'acorn'

export type TableValue = string | number | boolean | null | readonly TableValue[] | {readonly [key:string]:TableValue}

// Private pack tables are data. Never import or evaluate JavaScript from a picked folder.
function value(node:Expression|Super|null|undefined):TableValue{
  if(!node)throw Error('Expected literal table data')
  switch(node.type){
    case 'Literal':{
      const lit=node as Literal
      if('regex' in lit||'bigint' in lit)break
      return lit.value as string|number|boolean|null
    }
    case 'UnaryExpression':
      if(node.operator==='-'&&node.argument.type==='Literal'&&typeof node.argument.value==='number')
        return -node.argument.value
      break
    case 'ArrayExpression':
      return node.elements.map(el=>{
        if(!el||el.type==='SpreadElement')throw Error('Expected literal table data')
        return value(el)
      })
    case 'ObjectExpression':
      return Object.fromEntries(node.properties.map(p=>{
        if(p.type!=='Property'||p.computed||p.kind!=='init'||p.shorthand||p.method)throw Error('Invalid table property')
        const key=p.key.type==='Identifier'?p.key.name:p.key.type==='Literal'?String(p.key.value):undefined
        if(key===undefined)throw Error('Invalid table property')
        return [key,value(p.value as Expression)]
      }))
    case 'CallExpression':{
      const c=node.callee
      if(c.type==='MemberExpression'&&!c.computed&&c.object.type==='Identifier'&&c.object.name==='Object'&&
        c.property.type==='Identifier'&&c.property.name==='freeze'&&node.arguments.length===1){
        const arg=node.arguments[0]
        if(arg.type==='SpreadElement')throw Error('Expected literal table data')
        return Object.freeze(value(arg))
      }
    }
  }
  throw Error('Expected literal table data')
}

export function parseTable(key:string,input:string):Record<string,TableValue>{
  if(key.endsWith('.json'))return JSON.parse(input) as Record<string,TableValue>
  const entries=parse(input,{ecmaVersion:2022,sourceType:'module'}).body.map((statement:Node)=>{
    if(statement.type!=='ExportNamedDeclaration')throw Error('Invalid generated table '+key)
    const d=(statement as {declaration?:{kind?:string,declarations?:Array<{id:Node,init?:Expression|null}>}}).declaration
    if(d?.kind!=='const'||!d.declarations||d.declarations.length!==1)
      throw Error('Invalid generated table '+key)
    const {id,init}=d.declarations[0]
    if(id.type!=='Identifier'||!init)throw Error('Invalid generated table '+key)
    return [(id as unknown as {name:string}).name,value(init)] as const
  })
  return Object.fromEntries(entries)
}
