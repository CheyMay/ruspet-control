// SQL expressions use trusted table aliases. A JSON null or an empty array
// still represents a returned field and must take precedence over older data.
export function bitrixTaskCrmRefsSql(raw:string){
 return `COALESCE(${raw}->'UF_CRM_TASK',${raw}->'ufCrmTask',${raw}->'uf_crm_task')`;
}
