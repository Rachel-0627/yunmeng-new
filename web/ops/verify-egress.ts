import assert from 'node:assert/strict'
import { planEgress,isPublicV4 } from '../lib/gateway/egress-policy'
import type { RouteConfig } from '../lib/gateway/route-types'
const config:RouteConfig={mode:'real',provider:'fixture',origin:'https://example.com',upstreamGroup:'test-group',upstreamModel:'fixture',channelId:1,protocol:'openai',authStyle:'bearer',credentialRef:'YUNMENG_ROUTE_KEY_FIXTURE',costs:{input:'1',output:'5',cacheRead:null,cacheWrite:null},evidence:'fixture only'}
const allowed=[{provider:config.provider,origin:config.origin,credentialRef:config.credentialRef!,protocol:config.protocol,authStyle:config.authStyle,upstreamGroup:config.upstreamGroup}]
assert.equal(planEgress(config,allowed,['93.184.215.14']).pinnedAddress,'93.184.215.14')
for(const ip of ['0.0.0.0','10.0.0.1','127.0.0.1','169.254.169.254','172.16.0.1','192.168.1.1','100.64.0.1','198.18.0.1','192.0.2.1','198.51.100.1','203.0.113.1','224.0.0.1','255.255.255.255','::1','::ffff:127.0.0.1'])assert.equal(isPublicV4(ip),false,ip)
assert.throws(()=>planEgress(config,allowed,['93.184.215.14','127.0.0.1']),/公网/)
assert.throws(()=>planEgress(config,[],['93.184.215.14']),/授权/)
assert.throws(()=>planEgress({...config,origin:'https://other.example.com'},allowed,['93.184.215.14']),/授权/)
assert.throws(()=>planEgress({...config,upstreamGroup:'other'},allowed,['93.184.215.14']),/授权/)
assert.throws(()=>planEgress({...config,credentialRef:'YUNMENG_ROUTE_KEY_OTHER'},allowed,['93.184.215.14']),/授权/)
assert.throws(()=>planEgress(config,[...allowed,...allowed],['93.184.215.14']),/唯一/)
assert.equal(planEgress(config,allowed,['93.184.215.14']).redirect,'error')
console.log('egress policy allowlist, credential binding and private/mixed IP rejection passed; zero network calls')
