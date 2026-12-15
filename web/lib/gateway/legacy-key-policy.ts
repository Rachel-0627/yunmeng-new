/** 非空 scope 是迁移来源的权限边界；新增模型不会自动扩展旧密钥权限。 */
export function allowsLegacyModel(key:{legacyModelScope:string[]|null},modelId:string){return key.legacyModelScope===null||Array.isArray(key.legacyModelScope)&&key.legacyModelScope.includes(modelId)}
