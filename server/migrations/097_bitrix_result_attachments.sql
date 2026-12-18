CREATE TABLE bitrix_result_attachments (
 result_file_id uuid PRIMARY KEY REFERENCES task_result_files ON DELETE CASCADE,
 external_task_id bigint NOT NULL CHECK(external_task_id>0),
 folder_id bigint NOT NULL CHECK(folder_id>0),
 disk_file_id bigint CHECK(disk_file_id>0),
 attachment_id bigint CHECK(attachment_id>0),
 uploading boolean NOT NULL DEFAULT false,
 attaching boolean NOT NULL DEFAULT false
);
