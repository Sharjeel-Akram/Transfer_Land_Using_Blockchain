CREATE DATABASE IF NOT EXISTS `test`;
USE `test`;

CREATE TABLE IF NOT EXISTS `user` (
    `user_cnic` VARCHAR(20) NOT NULL,
    `username` VARCHAR(100) NOT NULL,
    `email` VARCHAR(150) NULL,
    `mobile` VARCHAR(20) NULL,
    `role` VARCHAR(32) NOT NULL DEFAULT 'creator',
    `password` VARCHAR(255) NOT NULL,
    `private_key` VARCHAR(255) NOT NULL,
    `is_verified` TINYINT NOT NULL DEFAULT 0,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`user_cnic`),
    UNIQUE KEY `uq_user_private_key` (`private_key`)
);

CREATE TABLE IF NOT EXISTS `land_record` (
    `land_id` VARCHAR(128) NOT NULL,
    `user_cnic` VARCHAR(20) NOT NULL,
    `owner_username` VARCHAR(100) NULL,
    `district` VARCHAR(100) NOT NULL,
    `tehsil` VARCHAR(100) NOT NULL,
    `mauza` VARCHAR(100) NOT NULL,
    `khatuni` VARCHAR(100) NOT NULL,
    `land_size` VARCHAR(100) NOT NULL,
    `land_price` VARCHAR(100) NOT NULL,
    `description` TEXT NULL,
    `verification_status` TINYINT NOT NULL DEFAULT 0,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`land_id`),
    UNIQUE KEY `uq_land_khatuni` (`khatuni`)
);

CREATE TABLE IF NOT EXISTS `buyer_requests` (
    `request_id` INT NOT NULL AUTO_INCREMENT,
    `land_id` VARCHAR(128) NOT NULL,
    `seller_cnic` VARCHAR(20) NOT NULL,
    `buyer_cnic` VARCHAR(20) NOT NULL,
    `status` TINYINT NOT NULL DEFAULT 0,
    PRIMARY KEY (`request_id`),
    UNIQUE KEY `uq_request_land` (`land_id`),
    KEY `idx_request_buyer` (`buyer_cnic`),
    KEY `idx_request_seller` (`seller_cnic`)
);

CREATE TABLE IF NOT EXISTS `transfer_requests` (
    `transfer_id` INT NOT NULL AUTO_INCREMENT,
    `land_id` VARCHAR(128) NOT NULL,
    `current_owner` VARCHAR(100) NOT NULL,
    `current_owner_cnic` VARCHAR(20) NOT NULL,
    `new_owner` VARCHAR(100) NOT NULL,
    `status` TINYINT NOT NULL DEFAULT 0,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`transfer_id`),
    KEY `idx_transfer_land` (`land_id`),
    KEY `idx_transfer_status` (`status`)
);

CREATE TABLE IF NOT EXISTS `schema_migrations` (
    `name` VARCHAR(64) NOT NULL,
    `applied_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`name`)
);

CREATE TABLE IF NOT EXISTS `workflow_files` (
    `file_id` INT NOT NULL AUTO_INCREMENT,
    `land_id` VARCHAR(128) NULL,
    `case_id` INT NULL,
    `file_kind` VARCHAR(32) NOT NULL,
    `storage_name` VARCHAR(100) NOT NULL,
    `original_name` VARCHAR(255) NOT NULL,
    `mime_type` VARCHAR(100) NOT NULL,
    `sha256` CHAR(64) NOT NULL,
    `uploaded_by_cnic` VARCHAR(20) NOT NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`file_id`),
    UNIQUE KEY `uq_workflow_storage_name` (`storage_name`),
    KEY `idx_workflow_files_land` (`land_id`),
    KEY `idx_workflow_files_case` (`case_id`)
);

CREATE TABLE IF NOT EXISTS `property_transfer_cases` (
    `case_id` INT NOT NULL AUTO_INCREMENT,
    `land_id` VARCHAR(128) NOT NULL,
    `seller_cnic` VARCHAR(20) NOT NULL,
    `buyer_cnic` VARCHAR(20) NOT NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'admin_review',
    `agreement_json` LONGTEXT NULL,
    `agreement_hash` CHAR(64) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`case_id`),
    KEY `idx_property_case_land_status` (`land_id`, `status`),
    KEY `idx_property_case_seller` (`seller_cnic`),
    KEY `idx_property_case_buyer` (`buyer_cnic`)
);

CREATE TABLE IF NOT EXISTS `land_change_requests` (
    `request_id` INT NOT NULL AUTO_INCREMENT,
    `land_id` VARCHAR(128) NOT NULL,
    `requester_cnic` VARCHAR(20) NOT NULL,
    `request_type` VARCHAR(16) NOT NULL,
    `requested_data` LONGTEXT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'pending',
    `reviewer_cnic` VARCHAR(20) NULL,
    `reviewer_comment` VARCHAR(500) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`request_id`),
    KEY `idx_land_change_status` (`status`, `created_at`),
    KEY `idx_land_change_land` (`land_id`, `status`),
    KEY `idx_land_change_requester` (`requester_cnic`)
);

CREATE TABLE IF NOT EXISTS `workflow_case_files` (
    `case_id` INT NOT NULL,
    `file_id` INT NOT NULL,
    PRIMARY KEY (`case_id`, `file_id`),
    KEY `idx_workflow_case_file` (`file_id`)
);

CREATE TABLE IF NOT EXISTS `workflow_signatures` (
    `signature_id` INT NOT NULL AUTO_INCREMENT,
    `entity_type` VARCHAR(16) NOT NULL,
    `entity_id` VARCHAR(128) NOT NULL,
    `signer_role` VARCHAR(24) NOT NULL,
    `signer_cnic` VARCHAR(20) NOT NULL,
    `document_hash` CHAR(64) NOT NULL,
    `digital_signature` MEDIUMTEXT NOT NULL,
    `signer_certificate` MEDIUMTEXT NOT NULL,
    `visible_signature_png` MEDIUMBLOB NOT NULL,
    `signed_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`signature_id`),
    UNIQUE KEY `uq_workflow_signature_stage` (`entity_type`, `entity_id`, `signer_role`)
);

CREATE TABLE IF NOT EXISTS `workflow_events` (
    `event_id` BIGINT NOT NULL AUTO_INCREMENT,
    `entity_type` VARCHAR(16) NOT NULL,
    `entity_id` VARCHAR(128) NOT NULL,
    `actor_cnic` VARCHAR(20) NULL,
    `actor_role` VARCHAR(24) NOT NULL,
    `action` VARCHAR(64) NOT NULL,
    `details_json` TEXT NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`event_id`),
    KEY `idx_workflow_events_entity` (`entity_type`, `entity_id`, `created_at`)
);
