export function DepartmentSyncNotice({error,cached}:{error:string;cached:boolean}){
 return <div role="status">
  <p className="red-text">{error}{cached&&' Показана последняя подтверждённая структура.'}</p>
  {error.includes('(department)')&&<details className="report-more">
   <summary>Как подключить подразделения из Битрикс24</summary>
   <ol>
    <li>Войдите под владельцем входящего вебхука. В разделе «Разработчикам» откройте интеграцию РУСПЭТ.</li>
    <li>Внизу формы откройте «Настройка прав» → «+ выбрать». Добавьте «Структура компании» с кодом <code>department</code>. Оставьте остальные права включёнными и сохраните вебхук.</li>
    <li>В генераторе запросов выберите <code>department.get</code>. Если вернулся список отделов, дождитесь следующего обновления сотрудников в РУСПЭТ.</li>
   </ol>
   <p>Если администратор сохранит чужой вебхук, Битрикс24 сменит его ключ и обмен остановится до обновления ключа на сервере.</p>
   <a href="https://apidocs.bitrix24.ru/api-reference/departments/department-get.html" target="_blank" rel="noopener noreferrer">Документация Битрикс24 ↗</a>
  </details>}
 </div>;
}
