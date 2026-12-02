/* eslint-disable linebreak-style */
/* eslint-disable curly */
/* eslint-disable quotes */
/* eslint-disable linebreak-style */
/* eslint-disable indent */
/* eslint-disable linebreak-style */
/* eslint-disable no-mixed-spaces-and-tabs */
/* eslint-disable no-undef */
/* eslint-disable no-unused-vars */
/* eslint-disable no-inner-declarations */
/* eslint-disable no-redeclare */
/* eslint-disable eqeqeq */
/* eslint-disable no-var */
/* eslint-disable strict */
//var path=require('path')S

const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { NONE } = require('fabric-network/lib/impl/event/defaulteventhandlerstrategies.js');
const router = express.Router();
const privateUploadDirectory = path.join(__dirname, 'private-uploads');

function uploadExtension(mimetype) {
	const extensions = {
		'image/jpeg': '.jpg',
		'image/png': '.png',
		'image/webp': '.webp',
		'application/pdf': '.pdf'
	};
	return extensions[mimetype] || '';
}

const privateUploadStorage = multer.diskStorage({
	destination: function (req, file, callback) {
		fs.mkdirSync(privateUploadDirectory, { recursive: true });
		callback(null, privateUploadDirectory);
	},
	filename: function (req, file, callback) {
		callback(null, `${crypto.randomBytes(18).toString('hex')}${uploadExtension(file.mimetype)}`);
	}
});

const landUpload = multer({
	storage: privateUploadStorage,
	limits: { files: 6, fileSize: 10 * 1024 * 1024 },
	fileFilter: function (req, file, callback) {
		const isPhoto = file.fieldname === 'photos' &&
			['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype);
		const isDeed = file.fieldname === 'deed' && file.mimetype === 'application/pdf';
		callback(isPhoto || isDeed ? null : new Error('Upload up to five JPG, PNG, or WebP photos and one PDF deed.'), isPhoto || isDeed);
	}
}).fields([
	{ name: 'photos', maxCount: 5 },
	{ name: 'deed', maxCount: 1 }
]);

function hashPassword(password) {
	const salt = crypto.randomBytes(16).toString('hex');
	const hash = crypto.scryptSync(password, salt, 64).toString('hex');
	return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password, storedHash) {
	if (typeof password !== 'string' || typeof storedHash !== 'string') {
		return false;
	}

	const [algorithm, salt, hash] = storedHash.split('$');
	if (algorithm !== 'scrypt' || !/^[0-9a-f]{32}$/i.test(salt) || !/^[0-9a-f]{128}$/i.test(hash)) {
		return false;
	}

	const expected = Buffer.from(hash, 'hex');
	const actual = crypto.scryptSync(password, salt, 64);
	return crypto.timingSafeEqual(actual, expected);
}

function queryDatabase(sql, values) {
	const mysql = require('mysql');
	const db = mysql.createConnection({
		host: 'localhost',
		user: 'root',
		password: '',
		database: 'test',
	});

	return new Promise((resolve, reject) => {
		db.connect((connectError) => {
			if (connectError) {
				db.destroy();
				reject(connectError);
				return;
			}

			db.query(sql, values, (queryError, result) => {
				db.end((endError) => {
					if (queryError) {
						reject(queryError);
					} else if (endError) {
						reject(endError);
					} else {
						resolve(result);
					}
				});
			});
		});
	});
}

function isPatwariUser(user) {
	return Boolean(user && String(user.role || '').trim().toLowerCase() === 'patwari');
}

async function getActiveLandOwnerUsername(land) {
	const owners = await queryDatabase(
		"SELECT username FROM user WHERE user_cnic = ? AND role = 'creator' AND is_verified = 1",
		[land.user_cnic]
	);
	if (!owners.length) return null;
	const username = String(land.owner_username || owners[0].username).trim();
	return owners[0].username === username ? username : null;
}

function extractWalletPrivateKey(userIdentity) {
	if (!userIdentity || userIdentity.type !== 'X.509' || !userIdentity.credentials || !userIdentity.credentials.privateKey) {
		return null;
	}
	const pk1 = userIdentity.credentials.privateKey.substr(27, 66);
	const pk2 = userIdentity.credentials.privateKey.substr(95, 64);
	const pk3 = userIdentity.credentials.privateKey.substr(161, 56);
	return pk1.trim() + pk2.trim() + pk3.trim();
}

function wantsJsonResponse(req) {
	return Boolean(req.xhr || (req.headers.accept && req.headers.accept.includes('application/json')));
}

async function getSessionUser(req) {
	if (!req.session || !req.session.userid) {
		const error = new Error('Please log in before managing land records');
		error.statusCode = 401;
		throw error;
	}

	const users = await queryDatabase(
		'SELECT user_cnic, username, email, mobile, role, is_verified FROM user WHERE user_cnic = ?',
		[req.session.userid]
	);
	if (users.length === 0) {
		const error = new Error('The signed-in user was not found');
		error.statusCode = 401;
		throw error;
	}
	const user = users[0];
	if (Number(user.is_verified) !== 1) {
		const error = new Error('Your account is not active or has been suspended by the Super Admin.');
		error.statusCode = 403;
		throw error;
	}
	return user;
}

async function attachSessionContext(req, res, next) {
	res.locals.currentUser = null;
	res.locals.isPatwari = false;
	res.locals.isCreator = false;
	res.locals.isReader = false;

	if (!req.session || !req.session.userid) {
		return next();
	}

	try {
		await ensureAdminSchema();
		const users = await queryDatabase(
			'SELECT user_cnic, username, email, mobile, role, is_verified FROM user WHERE user_cnic = ?',
			[req.session.userid]
		);
		if (users && users.length > 0 && Number(users[0].is_verified) === 1) {
			const user = users[0];
			const role = String(user.role || 'creator').trim().toLowerCase();
			res.locals.currentUser = user;
			res.locals.isPatwari = role === 'patwari';
			res.locals.isCreator = role === 'creator';
			res.locals.isReader = role === 'reader';
		} else {
			delete req.session.userid;
			delete req.session.userRole;
		}
	} catch (error) {
		console.error('Session context lookup failed:', error.message);
	}
	return next();
}

function requireCitizen(req, res, next) {
	const user = res.locals.currentUser;
	if (!user) {
		if (wantsJsonResponse(req)) {
			return res.status(401).json({ success: false, message: 'Please log in to continue.' });
		}
		return res.redirect('/login_form');
	}
	if (isPatwariUser(user)) {
		if (wantsJsonResponse(req)) {
			return res.status(403).json({ success: false, message: 'Patwari accounts must use the Patwari Registrar Portal.' });
		}
		return res.redirect('/patwari/dashboard');
	}
	return next();
}

function requireAuthenticatedAppUser(req, res, next) {
	if (!res.locals.currentUser) {
		if (wantsJsonResponse(req)) {
			return res.status(401).json({ success: false, message: 'Please log in to continue.' });
		}
		return res.redirect('/login_form');
	}
	return next();
}

function requireLandRegistrar(req, res, next) {
	const user = res.locals.currentUser;
	if (!user) {
		if (wantsJsonResponse(req)) {
			return res.status(401).json({ success: false, message: 'Please log in to continue.' });
		}
		return res.redirect('/login_form');
	}
	const role = String(user.role || '').trim().toLowerCase();
	if (role === 'creator' || role === 'patwari') {
		return next();
	}
	const message = 'Only active Creator or Patwari accounts can manage land records.';
	if (wantsJsonResponse(req)) {
		return res.status(403).json({ success: false, message });
	}
	return res.status(403).render('access_denied', {
		errors: message,
		backUrl: '/user/dashboard',
		backLabel: 'Return to Citizen Dashboard'
	});
}

function requirePatwari(req, res, next) {
	const user = res.locals.currentUser;
	if (!user) {
		if (wantsJsonResponse(req)) {
			return res.status(401).json({ success: false, message: 'Patwari authentication required.' });
		}
		return res.redirect('/login_form');
	}
	if (!isPatwariUser(user)) {
		const message = 'Access denied: The Patwari Registrar Portal is restricted exclusively to Super Admin-authorized Patwari accounts.';
		if (wantsJsonResponse(req)) {
			return res.status(403).json({ success: false, message });
		}
		return res.status(403).render('access_denied', {
			errors: message,
			backUrl: '/user/dashboard',
			backLabel: 'Return to Citizen Dashboard'
		});
	}
	return next();
}

router.use(attachSessionContext);

async function withContract(identity, action) {
	const { Gateway, Wallets } = require('fabric-network');
	const path = require('path');
	const { buildCCPOrg1, buildWallet } = require('../../test-application/javascript/AppUtil.js');
	const wallet = await buildWallet(Wallets, path.join(__dirname, 'wallet'));
	const gateway = new Gateway();

	try {
		await gateway.connect(buildCCPOrg1(), {
			wallet,
			identity,
			discovery: { enabled: true, asLocalhost: true }
		});
		const network = await gateway.getNetwork('mychannel');
		return await action(network.getContract('basic'), wallet);
	} finally {
		gateway.disconnect();
	}
}

let schemaInitialized = false;
async function ensureAdminSchema() {
	if (schemaInitialized) return;
	const addColumnIfMissing = async (tableName, columnName, alterSql) => {
		const rows = await queryDatabase(
			'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
			[tableName, columnName]
		);
		if (!rows || rows.length === 0) {
			await queryDatabase(alterSql, []);
		}
	};

	await addColumnIfMissing('user', 'email', 'ALTER TABLE `user` ADD COLUMN `email` VARCHAR(150) NULL');
	await addColumnIfMissing('user', 'mobile', 'ALTER TABLE `user` ADD COLUMN `mobile` VARCHAR(20) NULL');
	await addColumnIfMissing('user', 'role', "ALTER TABLE `user` ADD COLUMN `role` VARCHAR(32) NOT NULL DEFAULT 'creator'");
	await addColumnIfMissing('user', 'is_verified', 'ALTER TABLE `user` ADD COLUMN `is_verified` TINYINT NOT NULL DEFAULT 0');
	await addColumnIfMissing('user', 'created_at', 'ALTER TABLE `user` ADD COLUMN `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP');

	await addColumnIfMissing('land_record', 'owner_username', 'ALTER TABLE `land_record` ADD COLUMN `owner_username` VARCHAR(100) NULL');
	await addColumnIfMissing('land_record', 'verification_status', 'ALTER TABLE `land_record` ADD COLUMN `verification_status` TINYINT NOT NULL DEFAULT 0');
	await addColumnIfMissing('land_record', 'created_at', 'ALTER TABLE `land_record` ADD COLUMN `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP');
	await addColumnIfMissing('land_record', 'description', 'ALTER TABLE `land_record` ADD COLUMN `description` TEXT NULL');

	await queryDatabase(
		`CREATE TABLE IF NOT EXISTS \`transfer_requests\` (
			\`transfer_id\` INT NOT NULL AUTO_INCREMENT,
			\`land_id\` VARCHAR(128) NOT NULL,
			\`current_owner\` VARCHAR(100) NOT NULL,
			\`current_owner_cnic\` VARCHAR(20) NOT NULL,
			\`new_owner\` VARCHAR(100) NOT NULL,
			\`status\` TINYINT NOT NULL DEFAULT 0,
			\`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			PRIMARY KEY (\`transfer_id\`),
			KEY \`idx_transfer_land\` (\`land_id\`),
			KEY \`idx_transfer_status\` (\`status\`)
		)`,
		[]
	);
	await queryDatabase(
		`CREATE TABLE IF NOT EXISTS \`schema_migrations\` (
			\`name\` VARCHAR(64) NOT NULL,
			\`applied_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			PRIMARY KEY (\`name\`)
		)`,
		[]
	);
	await queryDatabase(
		`CREATE TABLE IF NOT EXISTS \`workflow_files\` (
			\`file_id\` INT NOT NULL AUTO_INCREMENT,
			\`land_id\` VARCHAR(128) NULL,
			\`case_id\` INT NULL,
			\`file_kind\` VARCHAR(32) NOT NULL,
			\`storage_name\` VARCHAR(100) NOT NULL,
			\`original_name\` VARCHAR(255) NOT NULL,
			\`mime_type\` VARCHAR(100) NOT NULL,
			\`sha256\` CHAR(64) NOT NULL,
			\`uploaded_by_cnic\` VARCHAR(20) NOT NULL,
			\`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			PRIMARY KEY (\`file_id\`),
			UNIQUE KEY \`uq_workflow_storage_name\` (\`storage_name\`),
			KEY \`idx_workflow_files_land\` (\`land_id\`),
			KEY \`idx_workflow_files_case\` (\`case_id\`)
		)`,
		[]
	);
	await queryDatabase(
		`CREATE TABLE IF NOT EXISTS \`property_transfer_cases\` (
			\`case_id\` INT NOT NULL AUTO_INCREMENT,
			\`land_id\` VARCHAR(128) NOT NULL,
			\`seller_cnic\` VARCHAR(20) NOT NULL,
			\`buyer_cnic\` VARCHAR(20) NOT NULL,
			\`status\` VARCHAR(32) NOT NULL DEFAULT 'admin_review',
			\`agreement_json\` LONGTEXT NULL,
			\`agreement_hash\` CHAR(64) NULL,
			\`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			\`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
			PRIMARY KEY (\`case_id\`),
			KEY \`idx_property_case_land_status\` (\`land_id\`, \`status\`),
			KEY \`idx_property_case_seller\` (\`seller_cnic\`),
			KEY \`idx_property_case_buyer\` (\`buyer_cnic\`)
		)`,
		[]
	);
	await queryDatabase(
		`CREATE TABLE IF NOT EXISTS \`land_change_requests\` (
			\`request_id\` INT NOT NULL AUTO_INCREMENT,
			\`land_id\` VARCHAR(128) NOT NULL,
			\`requester_cnic\` VARCHAR(20) NOT NULL,
			\`request_type\` VARCHAR(16) NOT NULL,
			\`requested_data\` LONGTEXT NULL,
			\`status\` VARCHAR(16) NOT NULL DEFAULT 'pending',
			\`reviewer_cnic\` VARCHAR(20) NULL,
			\`reviewer_comment\` VARCHAR(500) NULL,
			\`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			\`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
			PRIMARY KEY (\`request_id\`),
			KEY \`idx_land_change_status\` (\`status\`, \`created_at\`),
			KEY \`idx_land_change_land\` (\`land_id\`, \`status\`),
			KEY \`idx_land_change_requester\` (\`requester_cnic\`)
		)`,
		[]
	);
	await queryDatabase(
		`CREATE TABLE IF NOT EXISTS \`workflow_case_files\` (
			\`case_id\` INT NOT NULL,
			\`file_id\` INT NOT NULL,
			PRIMARY KEY (\`case_id\`, \`file_id\`),
			KEY \`idx_workflow_case_file\` (\`file_id\`)
		)`,
		[]
	);
	await queryDatabase(
		`CREATE TABLE IF NOT EXISTS \`workflow_signatures\` (
			\`signature_id\` INT NOT NULL AUTO_INCREMENT,
			\`entity_type\` VARCHAR(16) NOT NULL,
			\`entity_id\` VARCHAR(128) NOT NULL,
			\`signer_role\` VARCHAR(24) NOT NULL,
			\`signer_cnic\` VARCHAR(20) NOT NULL,
			\`document_hash\` CHAR(64) NOT NULL,
			\`digital_signature\` MEDIUMTEXT NOT NULL,
			\`signer_certificate\` MEDIUMTEXT NOT NULL,
			\`visible_signature_png\` MEDIUMBLOB NOT NULL,
			\`signed_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			PRIMARY KEY (\`signature_id\`),
			UNIQUE KEY \`uq_workflow_signature_stage\` (\`entity_type\`, \`entity_id\`, \`signer_role\`)
		)`,
		[]
	);
	await queryDatabase(
		`CREATE TABLE IF NOT EXISTS \`workflow_events\` (
			\`event_id\` BIGINT NOT NULL AUTO_INCREMENT,
			\`entity_type\` VARCHAR(16) NOT NULL,
			\`entity_id\` VARCHAR(128) NOT NULL,
			\`actor_cnic\` VARCHAR(20) NULL,
			\`actor_role\` VARCHAR(24) NOT NULL,
			\`action\` VARCHAR(64) NOT NULL,
			\`details_json\` TEXT NULL,
			\`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			PRIMARY KEY (\`event_id\`),
			KEY \`idx_workflow_events_entity\` (\`entity_type\`, \`entity_id\`, \`created_at\`)
		)`,
		[]
	);

	schemaInitialized = true;
}

function cleanupUploadedFiles(files) {
	Object.keys(files || {}).forEach((field) => {
		(files[field] || []).forEach((file) => {
			try {
				fs.unlinkSync(file.path);
			} catch (error) {
				if (error.code !== 'ENOENT') console.error('Could not remove rejected upload:', error.message);
			}
		});
	});
}

function uploadedFilesAreValid(files) {
	const photos = files && files.photos ? files.photos : [];
	const deeds = files && files.deed ? files.deed : [];
	if (photos.length < 1 || photos.length > 5 || deeds.length !== 1) return false;
	return photos.every((file) => {
		const header = fs.readFileSync(file.path).subarray(0, 12);
		if (file.mimetype === 'image/jpeg') return header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
		if (file.mimetype === 'image/png') return header.subarray(0, 4).toString('hex') === '89504e47';
		if (file.mimetype === 'image/webp') return header.subarray(0, 4).toString() === 'RIFF' && header.subarray(8, 12).toString() === 'WEBP';
		return false;
	}) && (() => {
		const header = fs.readFileSync(deeds[0].path).subarray(0, 5).toString();
		return header === '%PDF-';
	})();
}

async function addWorkflowEvent(entityType, entityId, actor, action, details) {
	await queryDatabase('INSERT INTO workflow_events SET ?', {
		entity_type: entityType,
		entity_id: String(entityId),
		actor_cnic: actor && actor.user_cnic ? actor.user_cnic : null,
		actor_role: actor ? String(actor.role || 'superadmin') : 'superadmin',
		action,
		details_json: details ? JSON.stringify(details) : null
	});
}

function sha256(value) {
	return crypto.createHash('sha256').update(value).digest('hex');
}

async function createWalletSignature(username, payload) {
	const { Wallets } = require('fabric-network');
	const { buildWallet } = require('../../test-application/javascript/AppUtil.js');
	const wallet = await buildWallet(Wallets, path.join(__dirname, 'wallet'));
	const identity = await wallet.get(username);
	if (!identity || identity.type !== 'X.509' || !identity.credentials || !identity.credentials.privateKey || !identity.credentials.certificate) {
		throw new Error(`The enrolled X.509 signing identity for "${username}" is not available.`);
	}
	const signature = crypto.sign('sha256', Buffer.from(payload, 'utf8'), identity.credentials.privateKey).toString('base64');
	return {
		signature,
		certificate: identity.credentials.certificate,
		documentHash: sha256(payload)
	};
}

function verifyWorkflowSignature(signature, payload) {
	try {
		return signature.document_hash === sha256(payload) &&
			crypto.verify(
				'sha256',
				Buffer.from(payload, 'utf8'),
				signature.signer_certificate,
				Buffer.from(signature.digital_signature, 'base64')
			);
	} catch (error) {
		return false;
	}
}

function parseVisibleSignature(dataUrl) {
	if (typeof dataUrl !== 'string' || dataUrl.length > 1400000 || !dataUrl.startsWith('data:image/png;base64,')) {
		throw new Error('Draw your signature in the signing area before submitting.');
	}
	const image = Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64');
	if (image.length < 100 || image.length > 1024 * 1024 || image.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
		throw new Error('The drawn signature image is invalid.');
	}
	return image;
}

function buildLandReviewPayload(land) {
	return JSON.stringify({
		document_type: 'demo-land-registration-review',
		land_id: String(land.land_id),
		owner_username: String(land.owner_username || ''),
		owner_cnic: String(land.user_cnic || ''),
		district: String(land.district || ''),
		tehsil: String(land.tehsil || ''),
		mauza: String(land.mauza || ''),
		khatuni: String(land.khatuni || ''),
		land_size_sq_ft: String(land.land_size || ''),
		land_price_pkr: String(land.land_price || ''),
		description: String(land.description || '')
	});
}

function formatLandAddress(row) {
	return [row.district, row.tehsil, row.mauza, row.khatuni, 'Punjab', 'Pakistan'].filter(Boolean).join(' ');
}

function normalizeFabricAsset(record) {
	return {
		id: String(record.LandID || '').trim(),
		owner: String(record.Owner || '').trim(),
		address: String(record.Address || '').trim(),
		size: String(record.LandSize !== undefined ? record.LandSize : '').trim(),
		price: String(record.Price !== undefined ? record.Price : '').trim(),
		date: String(record.addedOn || '').trim(),
		docType: String(record.docType || 'asset').trim(),
		source: 'fabric'
	};
}

function assetsToLegacyLabelValues(assets) {
	const label = [];
	const values = [];
	assets.forEach((a) => {
		label.push('Address', 'LandID', 'LandSize', 'Owner', 'LandPrice', 'Date', 'Type');
		values.push(a.address, a.id, a.size, a.owner, a.price, a.date, a.docType);
	});
	return { label, values };
}

async function fetchRegistryAssets(identityUsername) {
	try {
		const raw = await withContract(identityUsername, async (contract) => {
			const res = await contract.evaluateTransaction('GetAllAssets');
			return res.toString();
		});
		const parsed = JSON.parse(raw);
		const assets = (Array.isArray(parsed) ? parsed : []).map(normalizeFabricAsset);
		const legacy = assetsToLegacyLabelValues(assets);
		return { source: 'fabric', assets, label: legacy.label, values: legacy.values };
	} catch (fabricError) {
		console.warn('Fabric GetAllAssets unavailable, falling back to MySQL:', fabricError.message);
		const rows = await queryDatabase(
			'SELECT land_id, user_cnic, owner_username, district, tehsil, mauza, khatuni, land_size, land_price, verification_status, created_at FROM land_record WHERE verification_status = 1 ORDER BY created_at DESC',
			[]
		);
		const assets = (rows || []).map((row) => ({
			id: String(row.land_id || '').trim(),
			owner: String(row.owner_username || row.user_cnic || '').trim(),
			address: formatLandAddress(row),
			size: String(row.land_size || '').trim(),
			price: String(row.land_price || '').trim(),
			date: row.created_at ? new Date(row.created_at).toLocaleDateString('en-US') : 'Verified',
			docType: 'asset',
			source: 'mysql'
		}));
		const legacy = assetsToLegacyLabelValues(assets);
		return { source: 'mysql', assets, label: legacy.label, values: legacy.values };
	}
}

async function fetchAssetById(identityUsername, landId) {
	try {
		const raw = await withContract(identityUsername, async (contract) => {
			const res = await contract.evaluateTransaction('ReadAsset', landId);
			return res.toString();
		});
		const parsed = JSON.parse(raw);
		const asset = normalizeFabricAsset(parsed);
		const legacy = assetsToLegacyLabelValues([asset]);
		return { source: 'fabric', asset, label: legacy.label, values: legacy.values };
	} catch (fabricError) {
		const rows = await queryDatabase(
			'SELECT land_id, user_cnic, owner_username, district, tehsil, mauza, khatuni, land_size, land_price, verification_status, created_at FROM land_record WHERE land_id = ? AND verification_status = 1',
			[landId]
		);
		if (!rows || rows.length === 0) {
			throw fabricError;
		}
		const row = rows[0];
		const asset = {
			id: String(row.land_id || '').trim(),
			owner: String(row.owner_username || row.user_cnic || '').trim(),
			address: formatLandAddress(row),
			size: String(row.land_size || '').trim(),
			price: String(row.land_price || '').trim(),
			date: row.created_at ? new Date(row.created_at).toLocaleDateString('en-US') : 'Verified',
			docType: 'asset',
			source: 'mysql'
		};
		const legacy = assetsToLegacyLabelValues([asset]);
		return { source: 'mysql', asset, label: legacy.label, values: legacy.values };
	}
}

async function fetchAssetHistory(identityUsername, landId) {
	const raw = await withContract(identityUsername, async (contract) => {
		const res = await contract.evaluateTransaction('GetAssetHistory', landId);
		return res.toString();
	});
	const parsed = JSON.parse(raw);
	const entries = (Array.isArray(parsed) ? parsed : []).map(normalizeFabricAsset);
	const legacy = assetsToLegacyLabelValues(entries);
	return { entries, label: legacy.label, values: legacy.values };
}

function safeTimingEqual(value, expected) {
	if (typeof value !== 'string' || typeof expected !== 'string') return false;
	const a = Buffer.from(value, 'utf8');
	const b = Buffer.from(expected, 'utf8');
	return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function requireSuperAdmin(req, res, next) {
	if (req.session && req.session.isSuperAdmin === true) {
		return next();
	}
	if (req.xhr || (req.headers.accept && req.headers.accept.includes('application/json'))) {
		return res.status(401).json({ success: false, message: 'Super Admin authentication required.' });
	}
	return res.redirect('/admin/login');
}

router.get('/admin', function (req, res) {
	if (req.session && req.session.isSuperAdmin) {
		return res.redirect('/admin/dashboard');
	}
	return res.redirect('/admin/login');
});

router.get('/admin/login', function (req, res) {
	if (req.session && req.session.isSuperAdmin) {
		return res.redirect('/admin/dashboard');
	}
	return res.render('admin_login', {
		layout: false,
		errors: {},
		success: {}
	});
});

router.post('/admin/login', function (req, res) {
	const username = String(req.body.username || '').trim();
	const password = String(req.body.password || '');
	const expectedUser = process.env.SUPER_ADMIN_USERNAME || 'superadmin';
	const expectedPass = process.env.SUPER_ADMIN_PASSWORD || 'Admin@1234';

	if (!username || !password) {
		return res.status(400).render('admin_login', {
			layout: false,
			errors: 'Administrator username and password are required.',
			success: {}
		});
	}

	if (!safeTimingEqual(username, expectedUser) || !safeTimingEqual(password, expectedPass)) {
		return res.status(401).render('admin_login', {
			layout: false,
			errors: 'Invalid Super Admin credentials.',
			success: {}
		});
	}

	req.session.isSuperAdmin = true;
	req.session.adminUser = username;
	return res.redirect('/admin/dashboard');
});

router.get('/admin/logout', function (req, res) {
	if (req.session) {
		delete req.session.isSuperAdmin;
		delete req.session.adminUser;
		delete req.session.adminFlash;
	}
	return res.redirect('/admin/login');
});

router.get('/admin/dashboard', requireSuperAdmin, async function (req, res) {
	const flash = req.session.adminFlash || {};
	delete req.session.adminFlash;

	try {
		await ensureAdminSchema();
		const users = await queryDatabase('SELECT user_cnic, username, email, mobile, role, is_verified, created_at FROM user ORDER BY created_at DESC', []);
		const lands = await queryDatabase('SELECT land_id, user_cnic, owner_username, district, tehsil, mauza, khatuni, land_size, land_price, description, verification_status, created_at FROM land_record ORDER BY created_at DESC', []);
		const transfers = await queryDatabase('SELECT transfer_id, land_id, current_owner, current_owner_cnic, new_owner, status, created_at FROM transfer_requests ORDER BY created_at DESC', []);
		const propertyCases = await queryDatabase(
			`SELECT ptc.*, seller.username AS seller_username, buyer.username AS buyer_username,
				lr.district, lr.tehsil, lr.mauza, lr.khatuni, lr.land_price
			FROM property_transfer_cases ptc
			LEFT JOIN user seller ON seller.user_cnic = ptc.seller_cnic
			LEFT JOIN user buyer ON buyer.user_cnic = ptc.buyer_cnic
			LEFT JOIN land_record lr ON lr.land_id = ptc.land_id
			ORDER BY ptc.created_at DESC`,
			[]
		);

		return res.render('admin_dashboard', {
			layout: false,
			adminUser: req.session.adminUser || 'superadmin',
			users: users || [],
			lands: lands || [],
			transfers: transfers || [],
			propertyCases: propertyCases || [],
			errors: flash.errors || {},
			success: flash.success || {}
		});
	} catch (error) {
		console.error('Admin dashboard query failed:', error);
		return res.render('admin_dashboard', {
			layout: false,
			adminUser: req.session.adminUser || 'superadmin',
			users: [],
			lands: [],
			transfers: [],
			propertyCases: [],
			errors: flash.errors || 'Database connection unavailable. Please verify MySQL is running.',
			success: flash.success || {}
		});
	}
});

router.post('/admin/verify_user', requireSuperAdmin, async function (req, res) {
	const cnic = String(req.body.user_cnic || '').trim();
	try {
		await ensureAdminSchema();
		const users = await queryDatabase('SELECT user_cnic, role FROM user WHERE user_cnic = ?', [cnic]);
		if (!cnic || users.length === 0) {
			req.session.adminFlash = { errors: `User CNIC ${cnic || '(empty)'} was not found.` };
		} else if (String(users[0].role || '').toLowerCase() === 'patwari') {
			req.session.adminFlash = { errors: 'Patwari accounts must be managed from the Patwari Control tab.' };
		} else {
			await queryDatabase('UPDATE user SET is_verified = 1 WHERE user_cnic = ?', [cnic]);
			req.session.adminFlash = { success: `User CNIC ${cnic} has been verified and activated.` };
		}
	} catch (error) {
		console.error(error);
		req.session.adminFlash = { errors: `Could not verify user ${cnic}: ${error.message}` };
	}
	return res.redirect('/admin/dashboard');
});

router.post('/admin/reject_user', requireSuperAdmin, async function (req, res) {
	const cnic = String(req.body.user_cnic || '').trim();
	try {
		await ensureAdminSchema();
		const users = await queryDatabase('SELECT user_cnic, role FROM user WHERE user_cnic = ?', [cnic]);
		if (!cnic || users.length === 0) {
			req.session.adminFlash = { errors: `User CNIC ${cnic || '(empty)'} was not found.` };
		} else if (String(users[0].role || '').toLowerCase() === 'patwari') {
			req.session.adminFlash = { errors: 'Patwari accounts must be managed from the Patwari Control tab.' };
		} else {
			await queryDatabase('UPDATE user SET is_verified = 2 WHERE user_cnic = ?', [cnic]);
			req.session.adminFlash = { success: `User CNIC ${cnic} registration was rejected.` };
		}
	} catch (error) {
		console.error(error);
		req.session.adminFlash = { errors: `Could not reject user ${cnic}: ${error.message}` };
	}
	return res.redirect('/admin/dashboard');
});

router.post('/admin/verify_land', requireSuperAdmin, async function (req, res) {
	const landId = String(req.body.land_id || '').trim();
	try {
		await ensureAdminSchema();
		const rows = await queryDatabase('SELECT * FROM land_record WHERE land_id = ?', [landId]);
		if (!rows || rows.length === 0) {
			req.session.adminFlash = { errors: `Land record "${landId}" was not found.` };
			return res.redirect('/admin/dashboard');
		}
		const land = rows[0];
		if (Number(land.verification_status) === 0) {
			const attachments = await queryDatabase(
				"SELECT file_kind FROM workflow_files WHERE land_id = ? AND file_kind IN ('land_photo', 'land_deed')",
				[landId]
			);
			if (!attachments.some((file) => file.file_kind === 'land_photo') || !attachments.some((file) => file.file_kind === 'land_deed')) {
				req.session.adminFlash = { errors: `Parcel "${landId}" must include at least one photo and a PDF deed before Patwari review.` };
				return res.redirect('/admin/dashboard');
			}
			await queryDatabase('UPDATE land_record SET verification_status = 3 WHERE land_id = ? AND verification_status = 0', [landId]);
			await addWorkflowEvent('land', landId, null, 'forwarded_to_patwari', { admin: req.session.adminUser || 'superadmin' });
			req.session.adminFlash = { success: `Parcel "${landId}" forwarded to Patwari review. No ledger asset has been created yet.` };
			return res.redirect('/admin/dashboard');
		}
		if (Number(land.verification_status) !== 4) {
			req.session.adminFlash = { errors: `Land record "${landId}" is no longer pending review.` };
			return res.redirect('/admin/dashboard');
		}
		const patwariSignatures = await queryDatabase(
			"SELECT * FROM workflow_signatures WHERE entity_type = 'land' AND entity_id = ? AND signer_role = 'patwari'",
			[landId]
		);
		if (!patwariSignatures.length || !verifyWorkflowSignature(patwariSignatures[0], buildLandReviewPayload(land))) {
			req.session.adminFlash = { errors: `Patwari's digital signature for parcel "${landId}" is missing or invalid.` };
			return res.redirect('/admin/dashboard');
		}
		const ownerRows = await queryDatabase(
			"SELECT user_cnic, username, role, is_verified FROM user WHERE user_cnic = ?",
			[land.user_cnic]
		);
		const owner = ownerRows && ownerRows.length > 0 ? ownerRows[0] : null;
		const ownerUsername = String(land.owner_username || (owner && owner.username) || '').trim();
		if (!owner || Number(owner.is_verified) !== 1 || String(owner.role || '').toLowerCase() !== 'creator' || owner.username !== ownerUsername) {
			req.session.adminFlash = { errors: `Cannot determine owner wallet identity for parcel "${landId}".` };
			return res.redirect('/admin/dashboard');
		}

		const Address = `${land.district} ${land.tehsil}  ${land.mauza} ${land.khatuni} Punjab Pakistan`;

		const { Wallets } = require('fabric-network');
		const FabricCAServices = require('fabric-ca-client');
		const path = require('path');
		const { buildCAClient, registerAndEnrollUser, enrollAdmin } = require('../../test-application/javascript/CAUtil.js');
		const { buildCCPOrg1, buildWallet } = require('../../test-application/javascript/AppUtil.js');
		const ccp = buildCCPOrg1();
		const caClient = buildCAClient(FabricCAServices, ccp, 'ca.org1.example.com');
		const wallet = await buildWallet(Wallets, path.join(__dirname, 'wallet'));
		await enrollAdmin(caClient, wallet, 'Org1MSP');
		await registerAndEnrollUser(caClient, wallet, 'Org1MSP', ownerUsername, 'org1.department1');

		await withContract(ownerUsername, async (contract) => {
			const attrvalue = await contract.evaluateTransaction('getattributevalue');
			if (String(attrvalue) !== 'creator') {
				throw new Error(`Owner "${ownerUsername}" does not possess the creator role attribute.`);
			}
			await contract.submitTransaction(
				'CreateAsset',
				String(land.land_id),
				Address,
				String(land.land_size),
				ownerUsername,
				String(land.land_price)
			);
		});

		await queryDatabase('UPDATE land_record SET verification_status = 1, owner_username = ? WHERE land_id = ? AND verification_status = 4', [ownerUsername, landId]);
		await addWorkflowEvent('land', landId, null, 'admin_final_approved_and_published', { owner_username: ownerUsername });
		req.session.adminFlash = { success: `Parcel "${landId}" verified and committed to Hyperledger Fabric!` };
	} catch (error) {
		console.error('Admin land verification failed:', error);
		req.session.adminFlash = { errors: `Failed to verify & commit parcel "${landId}": ${error.message}` };
	}
	return res.redirect('/admin/dashboard');
});

router.post('/admin/reject_land', requireSuperAdmin, async function (req, res) {
	const landId = String(req.body.land_id || '').trim();
	try {
		await ensureAdminSchema();
		const lands = await queryDatabase('SELECT verification_status FROM land_record WHERE land_id = ?', [landId]);
		if (!landId || lands.length === 0) {
			req.session.adminFlash = { errors: `Land submission "${landId || '(empty)'}" was not found.` };
		} else if (![0, 3, 4].includes(Number(lands[0].verification_status))) {
			req.session.adminFlash = { errors: `Land submission "${landId}" is no longer pending review.` };
		} else {
			await queryDatabase('UPDATE land_record SET verification_status = 2 WHERE land_id = ? AND verification_status IN (0, 3, 4)', [landId]);
			await addWorkflowEvent('land', landId, null, 'admin_rejected', {});
			req.session.adminFlash = { success: `Land submission "${landId}" was rejected.` };
		}
	} catch (error) {
		console.error(error);
		req.session.adminFlash = { errors: `Could not reject land "${landId}": ${error.message}` };
	}
	return res.redirect('/admin/dashboard');
});

router.get('/patwari/land/:landId/review', requirePatwari, async function (req, res) {
	try {
		await ensureAdminSchema();
		const landId = String(req.params.landId || '').trim();
		const rows = await queryDatabase('SELECT * FROM land_record WHERE land_id = ? AND verification_status = 3', [landId]);
		if (!rows.length) return res.status(404).send('This land parcel is not waiting for Patwari review.');
		const land = rows[0];
		const payload = buildLandReviewPayload(land);
		const files = await queryDatabase('SELECT file_id, file_kind, original_name, sha256 FROM workflow_files WHERE land_id = ? ORDER BY file_id', [landId]);
		const signatures = await queryDatabase(
			"SELECT * FROM workflow_signatures WHERE entity_type = 'land' AND entity_id = ? AND signer_role = 'patwari'",
			[landId]
		);
		return res.render('workflow_sign', {
			pageTitle: `Patwari Review — ${landId}`,
			entityLabel: 'Land registration review',
			entityId: landId,
			document: JSON.parse(payload),
			documentHash: sha256(payload),
			files,
			actionUrl: `/workflow/land/${encodeURIComponent(landId)}/sign`,
			decisionRequired: true,
			alreadySigned: signatures.length > 0,
			errors: req.session.workflowFlash || {}
		});
	} catch (error) {
		console.error('Could not open Patwari land review:', error);
		return res.status(500).send('Could not load the parcel review document.');
	} finally {
		delete req.session.workflowFlash;
	}
});

router.post('/workflow/land/:landId/sign', requirePatwari, async function (req, res) {
	const landId = String(req.params.landId || '').trim();
	try {
		await ensureAdminSchema();
		const actor = res.locals.currentUser;
		const rows = await queryDatabase('SELECT * FROM land_record WHERE land_id = ? AND verification_status = 3', [landId]);
		if (!rows.length) return res.status(409).send('This parcel is no longer waiting for Patwari review.');
		const decision = String(req.body.decision || '');
		if (!['approve', 'reject'].includes(decision)) return res.status(400).send('Choose approve or reject.');
		const land = rows[0];
		const payload = buildLandReviewPayload(land);
		const existingSignatures = await queryDatabase(
			"SELECT * FROM workflow_signatures WHERE entity_type = 'land' AND entity_id = ? AND signer_role = 'patwari'",
			[landId]
		);
		let signed;
		if (existingSignatures.length) {
			if (String(existingSignatures[0].signer_cnic) !== String(actor.user_cnic) || !verifyWorkflowSignature(existingSignatures[0], payload)) {
				throw new Error('An existing Patwari signature for this parcel is invalid or belongs to another account.');
			}
			signed = { documentHash: existingSignatures[0].document_hash };
		} else {
			const image = parseVisibleSignature(req.body.signatureData);
			signed = await createWalletSignature(actor.username, payload);
			await queryDatabase('INSERT INTO workflow_signatures SET ?', {
				entity_type: 'land',
				entity_id: landId,
				signer_role: 'patwari',
				signer_cnic: actor.user_cnic,
				document_hash: signed.documentHash,
				digital_signature: signed.signature,
				signer_certificate: signed.certificate,
				visible_signature_png: image
			});
		}
		const nextStatus = decision === 'approve' ? 4 : 2;
		await queryDatabase('UPDATE land_record SET verification_status = ? WHERE land_id = ? AND verification_status = 3', [nextStatus, landId]);
		await addWorkflowEvent('land', landId, actor, decision === 'approve' ? 'patwari_signed_and_approved' : 'patwari_signed_and_rejected', {
			comment: String(req.body.comment || '').trim().slice(0, 500),
			document_hash: signed.documentHash
		});
		req.session.workflowFlash = decision === 'approve'
			? 'Patwari signature recorded. The parcel is waiting for final Super Admin approval.'
			: 'Patwari rejection recorded with a verifiable signature.';
		return res.redirect('/patwari/dashboard');
	} catch (error) {
		console.error(`Patwari land signing failed for ${landId}:`, error);
		req.session.workflowFlash = error.code === 'ER_DUP_ENTRY'
			? 'A Patwari signature has already been recorded for this parcel.'
			: error.message;
		return res.redirect(`/patwari/land/${encodeURIComponent(landId)}/review`);
	}
});

router.get('/workflow/land/:landId', async function (req, res) {
	try {
		await ensureAdminSchema();
		if (!(req.session && req.session.isSuperAdmin) && !res.locals.currentUser) return res.redirect('/login_form');
		const landId = String(req.params.landId || '').trim();
		const rows = await queryDatabase('SELECT * FROM land_record WHERE land_id = ?', [landId]);
		if (!rows.length) return res.sendStatus(404);
		const land = rows[0];
		const user = res.locals.currentUser;
		const allowed = Boolean(req.session && req.session.isSuperAdmin) ||
			isPatwariUser(user) ||
			Number(land.verification_status) === 1 ||
			(user && String(user.user_cnic) === String(land.user_cnic));
		if (!allowed) return res.sendStatus(403);
		const files = await queryDatabase(
			'SELECT file_id, file_kind, original_name, sha256 FROM workflow_files WHERE land_id = ? ORDER BY file_id',
			[landId]
		);
		const events = await queryDatabase(
			`SELECT we.*, u.username AS actor_username
			FROM workflow_events we LEFT JOIN user u ON u.user_cnic = we.actor_cnic
			WHERE (we.entity_type = 'land' AND we.entity_id = ?)
				OR (we.entity_type = 'case' AND EXISTS (
					SELECT 1 FROM property_transfer_cases ptc
					WHERE ptc.land_id = ? AND CAST(ptc.case_id AS CHAR) = we.entity_id
				))
			ORDER BY we.event_id`,
			[landId, landId]
		);
		const signatures = await queryDatabase(
			"SELECT * FROM workflow_signatures WHERE entity_type = 'land' AND entity_id = ? AND signer_role = 'patwari'",
			[landId]
		);
		const transferHistory = await queryDatabase(
			`SELECT ptc.case_id, ptc.updated_at, seller.username AS seller_username, buyer.username AS buyer_username
			FROM property_transfer_cases ptc
			LEFT JOIN user seller ON seller.user_cnic = ptc.seller_cnic
			LEFT JOIN user buyer ON buyer.user_cnic = ptc.buyer_cnic
			WHERE ptc.land_id = ? AND ptc.status = 'completed'
			ORDER BY ptc.updated_at DESC`,
			[landId]
		);
		let ledgerHistory = [];
		let ledgerHistoryError = '';
		if ([1, 5].includes(Number(land.verification_status))) {
			const identityUsername = user ? user.username : land.owner_username;
			if (identityUsername) {
				try {
					const history = await fetchAssetHistory(identityUsername, landId);
					ledgerHistory = history.entries;
				} catch (historyError) {
					console.error(`Fabric history unavailable for parcel ${landId}:`, historyError.message);
					ledgerHistoryError = 'Blockchain history is temporarily unavailable; the recorded transfer timeline is shown below.';
				}
			} else {
				ledgerHistoryError = 'No enrolled owner identity is available to retrieve blockchain history.';
			}
		}
		const payload = buildLandReviewPayload(land);
		const admin = Boolean(req.session && req.session.isSuperAdmin);
		return res.render('workflow_land', {
			land,
			files,
			events,
			transferHistory,
			ledgerHistory,
			ledgerHistoryError,
			signature: signatures.length ? Object.assign({}, signatures[0], {
				valid: verifyWorkflowSignature(signatures[0], payload)
			}) : null,
			isAdmin: admin,
			isPatwari: isPatwariUser(user),
			isOwner: Boolean(user && String(user.user_cnic) === String(land.user_cnic)),
			layout: admin ? false : 'layout'
		});
	} catch (error) {
		console.error('Land document bundle could not be loaded:', error);
		return res.status(500).send('Could not load the parcel documents.');
	}
});

router.get('/workflow/files/:fileId', async function (req, res) {
	try {
		await ensureAdminSchema();
		if (!(req.session && req.session.isSuperAdmin) && !res.locals.currentUser) return res.redirect('/login_form');
		const fileId = Number(req.params.fileId);
		if (!Number.isInteger(fileId) || fileId < 1) return res.sendStatus(404);
		const files = await queryDatabase(
			`SELECT wf.*, lr.user_cnic AS land_owner_cnic, lr.verification_status AS land_status,
				ptc.status AS case_status, ptc.seller_cnic, ptc.buyer_cnic
			FROM workflow_files wf
			LEFT JOIN land_record lr ON lr.land_id = wf.land_id
			LEFT JOIN workflow_case_files wcf ON wcf.file_id = wf.file_id
			LEFT JOIN property_transfer_cases ptc ON ptc.case_id = wcf.case_id
			WHERE wf.file_id = ?`,
			[fileId]
		);
		if (!files.length) return res.sendStatus(404);
		const user = res.locals.currentUser;
		const admin = Boolean(req.session && req.session.isSuperAdmin === true);
		const patwari = isPatwariUser(user);
		const file = files.find((candidate) => {
			const isLandOwner = user && String(candidate.land_owner_cnic || '') === String(user.user_cnic);
			const caseVisible = ['seller_review', 'seller_sign', 'buyer_sign', 'patwari_sign', 'completed', 'seller_rejected'].includes(candidate.case_status);
			const isCaseParty = user && [String(candidate.seller_cnic || ''), String(candidate.buyer_cnic || '')].includes(String(user.user_cnic));
			const publicPhoto = candidate.file_kind === 'land_photo' && Number(candidate.land_status) === 1;
			return admin || patwari || isLandOwner || publicPhoto || (caseVisible && isCaseParty);
		});
		if (!file) return res.sendStatus(403);
		const storageName = String(file.storage_name || '');
		if (!/^[a-f0-9]{36}\.(jpg|png|webp|pdf)$/i.test(storageName)) return res.sendStatus(404);
		const filePath = path.join(privateUploadDirectory, storageName);
		if (!fs.existsSync(filePath)) return res.status(404).send('Stored document is unavailable.');
		res.set('Cache-Control', 'private, no-store');
		res.type(file.mime_type);
		if (file.file_kind === 'land_photo') return res.sendFile(filePath);
		res.set('Content-Disposition', `attachment; filename="${String(file.original_name || 'document').replace(/["\\\r\n]/g, '_')}"`);
		return res.sendFile(filePath);
	} catch (error) {
		console.error('Protected workflow file retrieval failed:', error);
		return res.status(500).send('Could not retrieve the protected document.');
	}
});

async function loadPropertyCase(caseId) {
	const rows = await queryDatabase(
		`SELECT ptc.*, lr.district, lr.tehsil, lr.mauza, lr.khatuni, lr.land_size, lr.land_price,
			lr.description, lr.user_cnic AS current_owner_cnic, lr.owner_username AS current_owner,
			seller.username AS seller_username, buyer.username AS buyer_username
		FROM property_transfer_cases ptc
		JOIN land_record lr ON lr.land_id = ptc.land_id
		JOIN user seller ON seller.user_cnic = ptc.seller_cnic
		JOIN user buyer ON buyer.user_cnic = ptc.buyer_cnic
		WHERE ptc.case_id = ?`,
		[caseId]
	);
	return rows.length ? rows[0] : null;
}

function caseSignerRole(status) {
	return ({
		seller_sign: 'seller',
		buyer_sign: 'buyer',
		patwari_sign: 'patwari'
	})[status] || null;
}

function canSignPropertyCase(caseRow, user) {
	if (!caseRow || !user) return false;
	if (caseRow.status === 'seller_sign') return String(user.user_cnic) === String(caseRow.seller_cnic);
	if (caseRow.status === 'buyer_sign') return String(user.user_cnic) === String(caseRow.buyer_cnic);
	if (caseRow.status === 'patwari_sign') return isPatwariUser(user);
	return false;
}

async function publishCompletedTransfer(caseRow, patwari) {
	const owner = await queryDatabase(
		"SELECT user_cnic, username FROM user WHERE user_cnic = ? AND role = 'creator' AND is_verified = 1",
		[caseRow.seller_cnic]
	);
	const buyer = await queryDatabase(
		"SELECT user_cnic, username FROM user WHERE user_cnic = ? AND role = 'creator' AND is_verified = 1",
		[caseRow.buyer_cnic]
	);
	if (!owner.length || !buyer.length || owner[0].username !== caseRow.seller_username || buyer[0].username !== caseRow.buyer_username) {
		throw new Error('Both seller and buyer must remain active Creator accounts until Inteqal is completed.');
	}
	await withContract(patwari.username, async (contract, wallet) => {
		if (!await wallet.get(buyer[0].username)) throw new Error('Buyer Fabric identity is no longer available.');
		const ledgerOwner = (await contract.evaluateTransaction('checkOwner', caseRow.land_id)).toString();
		if (ledgerOwner === owner[0].username) {
			await contract.submitTransaction('TransferAsset', caseRow.land_id, buyer[0].username);
		} else if (ledgerOwner !== buyer[0].username) {
			throw new Error(`Ledger owner "${ledgerOwner}" no longer matches the seller or buyer.`);
		}
		const verifiedOwner = (await contract.evaluateTransaction('checkOwner', caseRow.land_id)).toString();
		if (verifiedOwner !== buyer[0].username) throw new Error('Fabric did not confirm the requested new owner.');
	});
	await queryDatabase(
		'UPDATE land_record SET user_cnic = ?, owner_username = ? WHERE land_id = ? AND user_cnic = ? AND verification_status = 1',
		[buyer[0].user_cnic, buyer[0].username, caseRow.land_id, owner[0].user_cnic]
	);
	await queryDatabase("UPDATE property_transfer_cases SET status = 'completed' WHERE case_id = ? AND status = 'patwari_sign'", [caseRow.case_id]);
	await addWorkflowEvent('case', caseRow.case_id, patwari, 'inteqal_completed_on_demo_ledger', {
		land_id: caseRow.land_id,
		from: owner[0].username,
		to: buyer[0].username
	});
}

router.post('/workflow/case/:caseId/admin-decision', requireSuperAdmin, async function (req, res) {
	const caseId = Number(req.params.caseId);
	const decision = String(req.body.decision || '');
	try {
		await ensureAdminSchema();
		const caseRow = await loadPropertyCase(caseId);
		if (!caseRow || caseRow.status !== 'admin_review') return res.status(409).send('This purchase case is no longer waiting for Super Admin review.');
		if (!['approve', 'reject'].includes(decision)) return res.status(400).send('Choose approve or reject.');
		const status = decision === 'approve' ? 'seller_review' : 'admin_rejected';
		await queryDatabase('UPDATE property_transfer_cases SET status = ? WHERE case_id = ? AND status = ?', [status, caseId, 'admin_review']);
		await addWorkflowEvent('case', caseId, null, decision === 'approve' ? 'admin_approved_request' : 'admin_rejected_request', {
			admin: req.session.adminUser || 'superadmin'
		});
		req.session.adminFlash = { success: decision === 'approve'
			? `Purchase case #${caseId} approved. The seller may now review the buyer's identity.`
			: `Purchase case #${caseId} rejected.` };
		return res.redirect('/admin/dashboard');
	} catch (error) {
		console.error(`Admin decision failed for purchase case ${caseId}:`, error);
		req.session.adminFlash = { errors: `Could not process purchase case #${caseId}: ${error.message}` };
		return res.redirect('/admin/dashboard');
	}
});

router.post('/workflow/case/:caseId/seller-decision', requireCitizen, async function (req, res) {
	const caseId = Number(req.params.caseId);
	const decision = String(req.body.decision || '');
	try {
		const actor = await getSessionUser(req);
		const caseRow = await loadPropertyCase(caseId);
		if (!caseRow || caseRow.status !== 'seller_review' || String(caseRow.seller_cnic) !== String(actor.user_cnic)) {
			return res.status(403).send('This purchase case is not available for your seller review.');
		}
		if (!['approve', 'reject'].includes(decision)) return res.status(400).send('Choose approve or reject.');
		const nextStatus = decision === 'approve' ? 'seller_sign' : 'seller_rejected';
		await queryDatabase('UPDATE property_transfer_cases SET status = ? WHERE case_id = ? AND status = ?', [nextStatus, caseId, 'seller_review']);
		await addWorkflowEvent('case', caseId, actor, decision === 'approve' ? 'seller_approved_request' : 'seller_rejected_request', {});
		return res.redirect(`/workflow/case/${caseId}`);
	} catch (error) {
		console.error(`Seller decision failed for purchase case ${caseId}:`, error);
		return res.status(error.statusCode || 500).send(error.statusCode ? error.message : 'Could not process seller decision.');
	}
});

router.get('/workflow/case/:caseId', async function (req, res) {
	const caseId = Number(req.params.caseId);
	try {
		await ensureAdminSchema();
		const caseRow = await loadPropertyCase(caseId);
		if (!caseRow) return res.sendStatus(404);
		const admin = Boolean(req.session && req.session.isSuperAdmin);
		const user = res.locals.currentUser;
		const isSeller = user && String(user.user_cnic) === String(caseRow.seller_cnic);
		const isBuyer = user && String(user.user_cnic) === String(caseRow.buyer_cnic);
		const isPatwari = user && isPatwariUser(user);
		if (!admin && !isSeller && !isBuyer && !(isPatwari && ['patwari_sign', 'completed'].includes(caseRow.status))) return res.sendStatus(403);
		const identityVisible = admin || isBuyer ||
			(isSeller && ['seller_review', 'seller_sign', 'buyer_sign', 'patwari_sign', 'completed', 'seller_rejected'].includes(caseRow.status)) ||
			(isPatwari && ['patwari_sign', 'completed'].includes(caseRow.status));
		const files = await queryDatabase(
			`SELECT wf.file_id, wf.file_kind, wf.original_name, wf.sha256
			FROM workflow_files wf
			JOIN workflow_case_files wcf ON wcf.file_id = wf.file_id
			WHERE wcf.case_id = ? ORDER BY wf.file_id`,
			[caseId]
		);
		const events = await queryDatabase(
			`SELECT we.*, u.username AS actor_username
			FROM workflow_events we LEFT JOIN user u ON u.user_cnic = we.actor_cnic
			WHERE we.entity_type = 'case' AND we.entity_id = ? ORDER BY we.event_id`,
			[String(caseId)]
		);
		const signatures = await queryDatabase(
			`SELECT ws.signature_id, ws.signer_role, ws.signer_cnic, ws.document_hash, ws.digital_signature,
				ws.signer_certificate, ws.signed_at, u.username AS signer_username
			FROM workflow_signatures ws LEFT JOIN user u ON u.user_cnic = ws.signer_cnic
			WHERE ws.entity_type = 'case' AND ws.entity_id = ? ORDER BY ws.signature_id`,
			[String(caseId)]
		);
		const agreement = caseRow.agreement_json ? JSON.parse(caseRow.agreement_json) : null;
		const signaturesWithValidity = signatures.map((signature) => Object.assign({}, signature, {
			valid: agreement ? verifyWorkflowSignature(signature, caseRow.agreement_json) : false
		}));
		const safeCase = identityVisible ? caseRow : Object.assign({}, caseRow, {
			buyer_username: 'Anonymous requester',
			buyer_cnic: null
		});
		const visibleEvents = identityVisible ? events : events.map((event) => {
			if (String(event.actor_cnic || '') !== String(caseRow.buyer_cnic)) return event;
			return Object.assign({}, event, {
				actor_username: 'Anonymous requester',
				actor_cnic: null
			});
		});
		return res.render('workflow_case', {
			caseRow: safeCase,
			agreement: identityVisible ? agreement : null,
			identityVisible,
			isSeller,
			isBuyer,
			isAdmin: admin,
			isPatwari,
			files,
			events: visibleEvents,
			signatures: signaturesWithValidity,
			signingAllowed: canSignPropertyCase(caseRow, user)
		});
	} catch (error) {
		console.error(`Could not load property case ${caseId}:`, error);
		return res.status(500).send('Could not load the transfer case.');
	}
});

router.get('/workflow/case/:caseId/sign', requireAuthenticatedAppUser, async function (req, res) {
	const caseId = Number(req.params.caseId);
	try {
		const actor = await getSessionUser(req);
		const caseRow = await loadPropertyCase(caseId);
		if (!canSignPropertyCase(caseRow, actor)) return res.status(403).send('This case is not waiting for your signature.');
		const signatures = await queryDatabase(
			"SELECT * FROM workflow_signatures WHERE entity_type = 'case' AND entity_id = ? AND signer_role = ?",
			[String(caseId), caseSignerRole(caseRow.status)]
		);
		const agreement = JSON.parse(caseRow.agreement_json);
		return res.render('workflow_sign', {
			pageTitle: `Transfer Case #${caseId} Signature`,
			entityLabel: 'Demo sale agreement',
			entityId: String(caseId),
			document: agreement,
			documentHash: caseRow.agreement_hash,
			files: [],
			actionUrl: `/workflow/case/${caseId}/sign`,
			decisionRequired: false,
			alreadySigned: signatures.length > 0,
			errors: req.session.workflowFlash || {}
		});
	} catch (error) {
		console.error(`Could not open signature page for case ${caseId}:`, error);
		return res.status(500).send('Could not load the document for signing.');
	} finally {
		delete req.session.workflowFlash;
	}
});

router.post('/workflow/case/:caseId/sign', requireAuthenticatedAppUser, async function (req, res) {
	const caseId = Number(req.params.caseId);
	try {
		await ensureAdminSchema();
		const actor = await getSessionUser(req);
		const caseRow = await loadPropertyCase(caseId);
		if (!canSignPropertyCase(caseRow, actor)) return res.status(403).send('This case is not waiting for your signature.');
		const signerRole = caseSignerRole(caseRow.status);
		const payload = String(caseRow.agreement_json || '');
		if (!payload || sha256(payload) !== String(caseRow.agreement_hash)) throw new Error('The transfer document hash does not match the stored agreement.');
		const existing = await queryDatabase(
			"SELECT * FROM workflow_signatures WHERE entity_type = 'case' AND entity_id = ? AND signer_role = ?",
			[String(caseId), signerRole]
		);
		if (!existing.length) {
			const image = parseVisibleSignature(req.body.signatureData);
			const signed = await createWalletSignature(actor.username, payload);
			await queryDatabase('INSERT INTO workflow_signatures SET ?', {
				entity_type: 'case',
				entity_id: String(caseId),
				signer_role: signerRole,
				signer_cnic: actor.user_cnic,
				document_hash: signed.documentHash,
				digital_signature: signed.signature,
				signer_certificate: signed.certificate,
				visible_signature_png: image
			});
			await addWorkflowEvent('case', caseId, actor, `${signerRole}_digitally_signed`, { document_hash: signed.documentHash });
		} else if (!verifyWorkflowSignature(existing[0], payload) || String(existing[0].signer_cnic) !== String(actor.user_cnic)) {
			throw new Error('An existing signature for this stage is invalid or belongs to another account.');
		}

		if (signerRole === 'seller') {
			await queryDatabase("UPDATE property_transfer_cases SET status = 'buyer_sign' WHERE case_id = ? AND status = 'seller_sign'", [caseId]);
		} else if (signerRole === 'buyer') {
			await queryDatabase("UPDATE property_transfer_cases SET status = 'patwari_sign' WHERE case_id = ? AND status = 'buyer_sign'", [caseId]);
		} else {
			await publishCompletedTransfer(caseRow, actor);
		}
		return res.redirect(`/workflow/case/${caseId}`);
	} catch (error) {
		console.error(`Signature processing failed for case ${caseId}:`, error);
		req.session.workflowFlash = error.message;
		return res.redirect(`/workflow/case/${caseId}/sign`);
	}
});

router.get('/workflow/signatures/:signatureId/image', async function (req, res) {
	try {
		if (!(req.session && req.session.isSuperAdmin) && !res.locals.currentUser) return res.redirect('/login_form');
		const signatureId = Number(req.params.signatureId);
		const rows = await queryDatabase(
			`SELECT ws.visible_signature_png, ws.entity_type, ws.entity_id, ptc.status, ptc.seller_cnic, ptc.buyer_cnic,
				lr.user_cnic AS land_owner_cnic
			FROM workflow_signatures ws
			LEFT JOIN property_transfer_cases ptc ON ws.entity_type = 'case' AND ptc.case_id = ws.entity_id
			LEFT JOIN land_record lr ON ws.entity_type = 'land' AND lr.land_id = ws.entity_id
			WHERE ws.signature_id = ?`,
			[signatureId]
		);
		if (!rows.length) return res.sendStatus(404);
		const signature = rows[0];
		const user = res.locals.currentUser;
		const admin = Boolean(req.session && req.session.isSuperAdmin);
		const allowed = admin || isPatwariUser(user) ||
			(signature.entity_type === 'land' && user && String(signature.land_owner_cnic) === String(user.user_cnic)) ||
			(signature.entity_type === 'case' && user &&
				[String(signature.seller_cnic), String(signature.buyer_cnic)].includes(String(user.user_cnic)));
		if (!allowed) return res.sendStatus(403);
		res.set('Cache-Control', 'private, no-store');
		res.type('image/png');
		return res.send(signature.visible_signature_png);
	} catch (error) {
		console.error('Signature image retrieval failed:', error);
		return res.sendStatus(500);
	}
});

router.post('/admin/verify_transfer', requireSuperAdmin, async function (req, res) {
	const transferId = Number(req.body.transfer_id);
	req.session.adminFlash = {
		errors: `Direct transfer #${transferId} is disabled. Property transfers now require Super Admin, seller, buyer, and final Patwari signatures.`
	};
	return res.redirect('/admin/dashboard');
});

router.post('/admin/reject_transfer', requireSuperAdmin, async function (req, res) {
	const transferId = Number(req.body.transfer_id);
	try {
		await ensureAdminSchema();
		const rows = await queryDatabase('SELECT * FROM transfer_requests WHERE transfer_id = ?', [transferId]);
		if (!Number.isInteger(transferId) || transferId <= 0 || !rows || rows.length === 0) {
			req.session.adminFlash = { errors: `Transfer request #${req.body.transfer_id || '(empty)'} was not found.` };
		} else if (Number(rows[0].status) !== 0) {
			req.session.adminFlash = { errors: `Transfer request #${transferId} has already been processed.` };
		} else {
			await queryDatabase('UPDATE transfer_requests SET status = 2 WHERE transfer_id = ?', [transferId]);
			await queryDatabase('UPDATE buyer_requests SET status = 4 WHERE land_id = ? AND status = 3', [rows[0].land_id]);
			req.session.adminFlash = { success: `Transfer request #${transferId} was rejected.` };
		}
	} catch (error) {
		console.error(error);
		req.session.adminFlash = { errors: `Could not reject transfer #${transferId}: ${error.message}` };
	}
	return res.redirect('/admin/dashboard');
});

async function enrollPatwariWalletIdentity(username, cnic, email, mobile) {
	const { Wallets } = require('fabric-network');
	const FabricCAServices = require('fabric-ca-client');
	const path = require('path');
	const { buildCAClient, registerAndEnrollUser, enrollAdmin } = require('../../test-application/javascript/CAUtil.js');
	const { buildCCPOrg1, buildWallet } = require('../../test-application/javascript/AppUtil.js');

	const walletPath = path.join(__dirname, 'wallet');
	const wallet = await buildWallet(Wallets, walletPath);
	let userIdentity = await wallet.get(username);

	if (!userIdentity) {
		const ccp = buildCCPOrg1();
		const caClient = buildCAClient(FabricCAServices, ccp, 'ca.org1.example.com');
		await enrollAdmin(caClient, wallet, 'Org1MSP');
		await registerAndEnrollUser(caClient, wallet, 'Org1MSP', username, 'org1.department1', 'creator', username, cnic, email, mobile);
		userIdentity = await wallet.get(username);
	}

	const privateKey = extractWalletPrivateKey(userIdentity);
	if (!privateKey) {
		throw new Error('Fabric CA did not return an X.509 identity for Patwari.');
	}
	return privateKey;
}

router.post('/admin/patwari/create', requireSuperAdmin, async function (req, res) {
	const username = String(req.body.username || '').trim();
	const cnic = String(req.body.user_cnic || '').replace(/\D/g, '');
	const email = String(req.body.email || '').trim() || null;
	const mobile = String(req.body.mobile || '').replace(/\D/g, '') || null;
	const password = String(req.body.password || '');

	if (!/^[A-Za-z0-9._-]{3,50}$/.test(username)) {
		req.session.adminFlash = { errors: 'Patwari username must be 3-50 characters (letters, numbers, ., _, -).' };
		return res.redirect('/admin/dashboard');
	}
	if (!/^\d{13}$/.test(cnic)) {
		req.session.adminFlash = { errors: 'Patwari CNIC must be exactly 13 numeric digits.' };
		return res.redirect('/admin/dashboard');
	}
	if (password.length < 8) {
		req.session.adminFlash = { errors: 'Patwari password must be at least 8 characters long.' };
		return res.redirect('/admin/dashboard');
	}

	try {
		await ensureAdminSchema();
		const existing = await queryDatabase(
			'SELECT user_cnic, username FROM user WHERE user_cnic = ? OR LOWER(username) = LOWER(?)',
			[cnic, username]
		);
		if (existing && existing.length > 0) {
			req.session.adminFlash = { errors: `An account with CNIC "${cnic}" or username "${username}" already exists.` };
			return res.redirect('/admin/dashboard');
		}

		let privateKey = null;
		let walletWarning = '';
		try {
			privateKey = await enrollPatwariWalletIdentity(username, cnic, email, mobile);
		} catch (caErr) {
			console.warn('Fabric CA unavailable during Patwari creation, storing pending wallet key:', caErr.message);
			privateKey = `pending-ca-${crypto.randomBytes(16).toString('hex')}`;
			walletWarning = ' (Fabric CA offline: database account created; enroll wallet identity when Fabric is online.)';
		}

		await queryDatabase('INSERT INTO user SET ?', {
			user_cnic: cnic,
			username,
			email,
			mobile,
			role: 'patwari',
			password: hashPassword(password),
			private_key: privateKey,
			is_verified: 1
		});

		req.session.adminFlash = {
			success: `Patwari "${username}" (CNIC: ${cnic}) appointed and activated by Super Admin.${walletWarning}`
		};
	} catch (error) {
		console.error('Failed to create Patwari account:', error);
		req.session.adminFlash = { errors: `Could not create Patwari account: ${error.message}` };
	}
	return res.redirect('/admin/dashboard');
});

router.post('/admin/patwari/activate', requireSuperAdmin, async function (req, res) {
	const cnic = String(req.body.user_cnic || '').trim();
	try {
		await ensureAdminSchema();
		const rows = await queryDatabase("SELECT username FROM user WHERE user_cnic = ? AND role = 'patwari'", [cnic]);
		if (!rows || rows.length === 0) {
			req.session.adminFlash = { errors: `Patwari account with CNIC ${cnic || '(empty)'} was not found.` };
		} else {
			await queryDatabase("UPDATE user SET is_verified = 1 WHERE user_cnic = ? AND role = 'patwari'", [cnic]);
			req.session.adminFlash = { success: `Patwari "${rows[0].username}" (${cnic}) is now active.` };
		}
	} catch (error) {
		console.error(error);
		req.session.adminFlash = { errors: `Could not activate Patwari ${cnic}: ${error.message}` };
	}
	return res.redirect('/admin/dashboard');
});

router.post('/admin/patwari/suspend', requireSuperAdmin, async function (req, res) {
	const cnic = String(req.body.user_cnic || '').trim();
	try {
		await ensureAdminSchema();
		const rows = await queryDatabase("SELECT username FROM user WHERE user_cnic = ? AND role = 'patwari'", [cnic]);
		if (!rows || rows.length === 0) {
			req.session.adminFlash = { errors: `Patwari account with CNIC ${cnic || '(empty)'} was not found.` };
		} else {
			await queryDatabase("UPDATE user SET is_verified = 2 WHERE user_cnic = ? AND role = 'patwari'", [cnic]);
			req.session.adminFlash = { success: `Patwari "${rows[0].username}" (${cnic}) has been suspended by Super Admin.` };
		}
	} catch (error) {
		console.error(error);
		req.session.adminFlash = { errors: `Could not suspend Patwari ${cnic}: ${error.message}` };
	}
	return res.redirect('/admin/dashboard');
});

router.post('/admin/patwari/promote', requireSuperAdmin, async function (req, res) {
	const cnic = String(req.body.user_cnic || '').trim();
	try {
		await ensureAdminSchema();
		const rows = await queryDatabase('SELECT username, role, is_verified FROM user WHERE user_cnic = ?', [cnic]);
		if (!rows || rows.length === 0) {
			req.session.adminFlash = { errors: `User CNIC ${cnic || '(empty)'} was not found.` };
		} else if (String(rows[0].role || '').toLowerCase() === 'patwari') {
			req.session.adminFlash = { errors: `User "${rows[0].username}" is already a Patwari.` };
		} else if (String(rows[0].role || '').toLowerCase() !== 'creator' || Number(rows[0].is_verified) !== 1) {
			req.session.adminFlash = { errors: `Only an active Creator account can be promoted to Patwari.` };
		} else {
			await queryDatabase("UPDATE user SET role = 'patwari', is_verified = 1 WHERE user_cnic = ?", [cnic]);
			req.session.adminFlash = { success: `User "${rows[0].username}" (${cnic}) promoted to Patwari by Super Admin.` };
		}
	} catch (error) {
		console.error(error);
		req.session.adminFlash = { errors: `Could not promote user ${cnic}: ${error.message}` };
	}
	return res.redirect('/admin/dashboard');
});

router.post('/admin/patwari/demote', requireSuperAdmin, async function (req, res) {
	const cnic = String(req.body.user_cnic || '').trim();
	try {
		await ensureAdminSchema();
		const rows = await queryDatabase("SELECT username FROM user WHERE user_cnic = ? AND role = 'patwari'", [cnic]);
		if (!rows || rows.length === 0) {
			req.session.adminFlash = { errors: `Patwari account with CNIC ${cnic || '(empty)'} was not found.` };
		} else {
			await queryDatabase("UPDATE user SET role = 'creator' WHERE user_cnic = ? AND role = 'patwari'", [cnic]);
			req.session.adminFlash = { success: `Patwari "${rows[0].username}" (${cnic}) was demoted to regular Citizen (Creator) role.` };
		}
	} catch (error) {
		console.error(error);
		req.session.adminFlash = { errors: `Could not demote Patwari ${cnic}: ${error.message}` };
	}
	return res.redirect('/admin/dashboard');
});

router.post('/admin/patwari/reset_password', requireSuperAdmin, async function (req, res) {
	const cnic = String(req.body.user_cnic || '').trim();
	const newPassword = String(req.body.new_password || '');
	if (newPassword.length < 8) {
		req.session.adminFlash = { errors: 'New Patwari password must be at least 8 characters long.' };
		return res.redirect('/admin/dashboard');
	}
	try {
		await ensureAdminSchema();
		const rows = await queryDatabase("SELECT username FROM user WHERE user_cnic = ? AND role = 'patwari'", [cnic]);
		if (!rows || rows.length === 0) {
			req.session.adminFlash = { errors: `Patwari account with CNIC ${cnic || '(empty)'} was not found.` };
		} else {
			await queryDatabase("UPDATE user SET password = ? WHERE user_cnic = ? AND role = 'patwari'", [hashPassword(newPassword), cnic]);
			req.session.adminFlash = { success: `Password updated for Patwari "${rows[0].username}" (${cnic}).` };
		}
	} catch (error) {
		console.error(error);
		req.session.adminFlash = { errors: `Could not reset Patwari password: ${error.message}` };
	}
	return res.redirect('/admin/dashboard');
});

router.post('/admin/patwari/delete', requireSuperAdmin, async function (req, res) {
	const cnic = String(req.body.user_cnic || '').trim();
	try {
		await ensureAdminSchema();
		const rows = await queryDatabase("SELECT username FROM user WHERE user_cnic = ? AND role = 'patwari'", [cnic]);
		if (!rows || rows.length === 0) {
			req.session.adminFlash = { errors: `Patwari account with CNIC ${cnic || '(empty)'} was not found.` };
			return res.redirect('/admin/dashboard');
		}
		const lands = await queryDatabase('SELECT COUNT(*) AS cnt FROM land_record WHERE user_cnic = ?', [cnic]);
		if (lands && lands[0] && Number(lands[0].cnt) > 0) {
			req.session.adminFlash = {
				errors: `Cannot delete Patwari "${rows[0].username}" because ${lands[0].cnt} land record(s) reference this CNIC. Suspend or demote instead.`
			};
			return res.redirect('/admin/dashboard');
		}
		await queryDatabase("DELETE FROM user WHERE user_cnic = ? AND role = 'patwari'", [cnic]);
		req.session.adminFlash = { success: `Patwari account "${rows[0].username}" (${cnic}) was removed by Super Admin.` };
	} catch (error) {
		console.error(error);
		req.session.adminFlash = { errors: `Could not delete Patwari ${cnic}: ${error.message}` };
	}
	return res.redirect('/admin/dashboard');
});

// The router object is used in web applications to handle requests.
// router.post() refers to POST requests and router.get() referes to GET request.
// The difference between the two is that a GET request, is requesting data from a specified source and a POST
// request submits data to a specified resource to be processed.
// For example when you load a sign up page, that is a GET request as you are requesting data from the server
// and when you submit that form it's a POST request as your inputted data will be processed and assorted into
// a database, etc.

async function submitLandRecordForUser(user, body, files) {
	const Land_id = String(body.id || '').trim();
	const District = String(body.district || '').trim();
	const Tehsil = String(body.tehsil || '').trim();
	const Mauza = String(body.mauza || '').trim();
	const Khatuni = String(body.khatuni || '').trim();
	const Land_size = String(body.size || '').trim();
	const Land_price = String(body.value || '').trim();
	const description = String(body.description || '').trim();
	const patwari = isPatwariUser(user);
	const ownerCnic = patwari ? String(body.owner_cnic || '').replace(/\D/g, '') : user.user_cnic;

	const errors = [];
	if (!/^[A-Za-z0-9_-]+$/.test(Land_id)) errors.push('Valid Land ID must be provided (letters, numbers, hyphens, underscores)');
	if (!District) errors.push('District must be provided');
	if (!Tehsil) errors.push('Tehsil must be provided');
	if (!Mauza) errors.push('Mauza must be provided');
	if (!Khatuni) errors.push('Khatuni must be provided');
	if (!Land_size || isNaN(Number(Land_size)) || Number(Land_size) <= 0) errors.push('Valid Land Size must be provided');
	if (!Land_price || isNaN(Number(Land_price)) || Number(Land_price) <= 0) errors.push('Valid Price must be provided');
	if (description.length < 10 || description.length > 2000) errors.push('Land description must be between 10 and 2000 characters.');
	if (patwari && !/^\d{13}$/.test(ownerCnic)) errors.push('Select a valid active Creator CNIC as the parcel owner.');
	if (!uploadedFilesAreValid(files)) errors.push('Upload at least one valid land photo and one valid PDF deed (maximum five photos).');

	if (errors.length > 0) {
		return { ok: false, status: 400, errors };
	}

	let owner = user;
	if (patwari) {
		const owners = await queryDatabase(
			"SELECT user_cnic, username FROM user WHERE user_cnic = ? AND role = 'creator' AND is_verified = 1",
			[ownerCnic]
		);
		if (!owners || owners.length === 0) {
			return { ok: false, status: 404, errors: 'The selected owner must be an active Creator account.' };
		}
		owner = owners[0];
	}

	const existing = await queryDatabase('SELECT land_id FROM land_record WHERE land_id = ? OR khatuni = ?', [Land_id, Khatuni]);
	if (existing && existing.length > 0) {
		return { ok: false, status: 409, errors: 'A land record with this Land ID or Khatuni already exists.' };
	}

	await queryDatabase('INSERT INTO land_record SET ?', {
		user_cnic: owner.user_cnic,
		owner_username: owner.username,
		district: District,
		tehsil: Tehsil,
		mauza: Mauza,
		khatuni: Khatuni,
		land_id: Land_id,
		land_size: Land_size,
		land_price: Land_price,
		description,
		verification_status: 0
	});
	try {
		const uploaded = [];
		for (const file of (files.photos || [])) uploaded.push({ file, kind: 'land_photo' });
		uploaded.push({ file: files.deed[0], kind: 'land_deed' });
		for (const item of uploaded) {
			const contents = fs.readFileSync(item.file.path);
			await queryDatabase('INSERT INTO workflow_files SET ?', {
				land_id: Land_id,
				case_id: null,
				file_kind: item.kind,
				storage_name: path.basename(item.file.filename),
				original_name: String(item.file.originalname || 'upload').replace(/[^A-Za-z0-9._ -]/g, '_').slice(0, 250),
				mime_type: item.file.mimetype,
				sha256: sha256(contents),
				uploaded_by_cnic: user.user_cnic
			});
		}
		await addWorkflowEvent('land', Land_id, user, 'submitted', {
			photo_count: files.photos.length,
			deed_sha256: sha256(fs.readFileSync(files.deed[0].path))
		});
	} catch (error) {
		await queryDatabase("DELETE FROM workflow_events WHERE entity_type = 'land' AND entity_id = ?", [Land_id]);
		await queryDatabase('DELETE FROM workflow_files WHERE land_id = ?', [Land_id]);
		await queryDatabase('DELETE FROM land_record WHERE land_id = ? AND verification_status = 0', [Land_id]);
		throw error;
	}

	return {
		ok: true,
		status: 200,
		success: 'Land parcel submitted! It is pending Super Admin verification before being committed to the blockchain ledger.'
	};
}

async function updateLandRecordForUser(user, body, changeRequestId = null) {
	const id = typeof body.id === 'string' ? body.id.trim() : '';
	const district = typeof body.district === 'string' ? body.district.trim() : '';
	const tehsil = typeof body.tehsil === 'string' ? body.tehsil.trim() : '';
	const mauza = typeof body.mauza === 'string' ? body.mauza.trim() : '';
	const khatuni = typeof body.khatuni === 'string' ? body.khatuni.trim() : '';
	const size = Number(body.size);
	const price = Number(body.value);

	if (!/^[A-Za-z0-9_-]+$/.test(id) || !district || !tehsil || !mauza || !khatuni ||
		!Number.isFinite(size) || size <= 0 || !Number.isFinite(price) || price <= 0) {
		return { ok: false, status: 400, errors: 'Provide a valid land ID, complete location, positive land size, and positive price.' };
	}

	const rows = await queryDatabase('SELECT user_cnic, owner_username, verification_status FROM land_record WHERE land_id = ?', [id]);
	if (rows.length === 0) {
		return { ok: false, status: 404, errors: 'Land record not found.' };
	}
	const patwari = isPatwariUser(user);
	if (!patwari && String(rows[0].user_cnic) !== String(user.user_cnic)) {
		return { ok: false, status: 403, errors: 'You do not own this land record.' };
	}
	if (!patwari && rows[0].owner_username && rows[0].owner_username !== user.username) {
		return { ok: false, status: 409, errors: 'The SQL owner does not match your account.' };
	}
	if (Number(rows[0].verification_status) !== 1) {
		return { ok: false, status: 409, errors: 'This land record must be verified by Super Admin before it can be updated.' };
	}
	const openCases = await queryDatabase(
		"SELECT case_id FROM property_transfer_cases WHERE land_id = ? AND status IN ('admin_review', 'seller_review', 'seller_sign', 'buyer_sign', 'patwari_sign')",
		[id]
	);
	if (openCases.length) return { ok: false, status: 409, errors: 'Parcel details are locked while a signed purchase case is in progress.' };
	const duplicateKhatuni = await queryDatabase(
		'SELECT land_id FROM land_record WHERE khatuni = ? AND land_id <> ?',
		[khatuni, id]
	);
	if (duplicateKhatuni.length) return { ok: false, status: 409, errors: 'That Khatuni is already assigned to another parcel.' };
	const pendingTransfers = await queryDatabase(
		'SELECT transfer_id FROM transfer_requests WHERE land_id = ? AND status = 0',
		[id]
	);
	if (pendingTransfers.length) return { ok: false, status: 409, errors: 'Parcel details are locked while a legacy transfer request is pending.' };
	const changeRequestSql = changeRequestId
		? "SELECT request_id FROM land_change_requests WHERE land_id = ? AND status IN ('pending', 'processing', 'failed') AND request_id <> ?"
		: "SELECT request_id FROM land_change_requests WHERE land_id = ? AND status IN ('pending', 'processing', 'failed')";
	const changeRequestParams = changeRequestId ? [id, changeRequestId] : [id];
	const pendingChanges = await queryDatabase(changeRequestSql, changeRequestParams);
	if (pendingChanges.length) return { ok: false, status: 409, errors: 'Another land change request is pending or requires reconciliation.' };
	const expectedLedgerOwner = patwari ? await getActiveLandOwnerUsername(rows[0]) : user.username;
	if (!expectedLedgerOwner) return { ok: false, status: 409, errors: 'The current parcel owner is not an active Creator account.' };

	const address = `${district} ${tehsil} ${mauza} ${khatuni} Punjab Pakistan`;
	try {
		await withContract(user.username, async (contract) => {
			const asset = JSON.parse((await contract.evaluateTransaction('ReadAsset', id)).toString());
			if (asset.Owner !== expectedLedgerOwner) {
				const error = new Error('The SQL owner does not match the current blockchain owner.');
				error.statusCode = 403;
				throw error;
			}
			await contract.submitTransaction('UpdateAsset', id, address, String(size), asset.Owner, String(price));
		});
	} catch (err) {
		if (err.statusCode) {
			return { ok: false, status: err.statusCode, errors: err.message };
		}
		throw err;
	}

	const updateSql = patwari
		? 'UPDATE land_record SET district = ?, tehsil = ?, mauza = ?, khatuni = ?, land_size = ?, land_price = ? WHERE land_id = ?'
		: 'UPDATE land_record SET district = ?, tehsil = ?, mauza = ?, khatuni = ?, land_size = ?, land_price = ? WHERE land_id = ? AND user_cnic = ?';
	const updateValues = [district, tehsil, mauza, khatuni, String(size), String(price), id];
	if (!patwari) updateValues.push(user.user_cnic);
	await queryDatabase(updateSql, updateValues);
	const synchronizedRows = await queryDatabase(
		'SELECT user_cnic, district, tehsil, mauza, khatuni, land_size, land_price FROM land_record WHERE land_id = ?',
		[id]
	);
	const expectedLandValues = [district, tehsil, mauza, khatuni, String(size), String(price)];
	const synchronizedLandValues = synchronizedRows.length
		? [synchronizedRows[0].district, synchronizedRows[0].tehsil, synchronizedRows[0].mauza,
			synchronizedRows[0].khatuni, synchronizedRows[0].land_size, synchronizedRows[0].land_price].map(String)
		: [];
	if (synchronizedRows.length !== 1 ||
		String(synchronizedRows[0].user_cnic) !== String(rows[0].user_cnic) ||
		synchronizedLandValues.some((value, index) => value !== expectedLandValues[index])) {
		throw new Error('Fabric was updated, but the SQL parcel row was not synchronized. Reconcile both records before retrying.');
	}
	await addWorkflowEvent('land', id, user, 'parcel_metadata_updated', {
		district,
		tehsil,
		mauza,
		khatuni,
		land_size: String(size),
		land_price: String(price)
	});
	return { ok: true, status: 200, success: 'Land record updated successfully.' };
}

async function deleteLandRecordForUser(user, body, changeRequestId = null) {
	const id = typeof body.id === 'string' ? body.id.trim() : '';
	if (!/^[A-Za-z0-9_-]+$/.test(id)) {
		return { ok: false, status: 400, errors: 'Provide a valid land ID.' };
	}

	const rows = await queryDatabase('SELECT user_cnic, owner_username, verification_status FROM land_record WHERE land_id = ?', [id]);
	if (rows.length === 0) {
		return { ok: false, status: 404, errors: 'Land record not found.' };
	}
	const patwari = isPatwariUser(user);
	if (!patwari && String(rows[0].user_cnic) !== String(user.user_cnic)) {
		return { ok: false, status: 403, errors: 'You do not own this land record.' };
	}
	if (!patwari && rows[0].owner_username && rows[0].owner_username !== user.username) {
		return { ok: false, status: 409, errors: 'The SQL owner does not match your account.' };
	}
	if (Number(rows[0].verification_status) !== 1) {
		return { ok: false, status: 409, errors: 'This land record must be verified by Super Admin before it can be deleted.' };
	}
	const openCases = await queryDatabase(
		"SELECT case_id FROM property_transfer_cases WHERE land_id = ? AND status IN ('admin_review', 'seller_review', 'seller_sign', 'buyer_sign', 'patwari_sign')",
		[id]
	);
	if (openCases.length) return { ok: false, status: 409, errors: 'This parcel cannot be deleted while a purchase case is in progress.' };
	const pendingTransfers = await queryDatabase(
		'SELECT transfer_id FROM transfer_requests WHERE land_id = ? AND status = 0',
		[id]
	);
	if (pendingTransfers && pendingTransfers.length > 0) {
		return { ok: false, status: 409, errors: 'This land record cannot be deleted while a transfer is pending Super Admin review.' };
	}
	const changeRequestSql = changeRequestId
		? "SELECT request_id FROM land_change_requests WHERE land_id = ? AND status IN ('pending', 'processing', 'failed') AND request_id <> ?"
		: "SELECT request_id FROM land_change_requests WHERE land_id = ? AND status IN ('pending', 'processing', 'failed')";
	const changeRequestParams = changeRequestId ? [id, changeRequestId] : [id];
	const pendingChanges = await queryDatabase(changeRequestSql, changeRequestParams);
	if (pendingChanges.length) {
		return { ok: false, status: 409, errors: 'Another land change request is pending or requires reconciliation.' };
	}
	const expectedLedgerOwner = patwari ? await getActiveLandOwnerUsername(rows[0]) : user.username;
	if (!expectedLedgerOwner) {
		return { ok: false, status: 409, errors: 'The current parcel owner is not an active Creator account.' };
	}

	try {
		await withContract(user.username, async (contract) => {
			const asset = JSON.parse((await contract.evaluateTransaction('ReadAsset', id)).toString());
			if (asset.Owner !== expectedLedgerOwner) {
				const error = new Error('The SQL owner does not match the current blockchain owner.');
				error.statusCode = 403;
				throw error;
			}
			await contract.submitTransaction('DeleteAsset', id);
		});
	} catch (err) {
		if (err.statusCode) {
			return { ok: false, status: err.statusCode, errors: err.message };
		}
		throw err;
	}

	await queryDatabase('DELETE FROM buyer_requests WHERE land_id = ?', [id]);
	const decommissioned = await queryDatabase(
		'UPDATE land_record SET verification_status = 5 WHERE land_id = ? AND verification_status = 1',
		[id]
	);
	if (decommissioned.affectedRows !== 1) {
		throw new Error('Fabric removed the active asset, but the SQL parcel row was not synchronized. Reconcile both records before retrying.');
	}
	await addWorkflowEvent('land', id, user, 'parcel_decommissioned', {});
	return { ok: true, status: 200, success: 'Land record deleted successfully.' };
}

async function submitLandChangeRequest(user, requestType, body) {
	const id = typeof body.id === 'string' ? body.id.trim() : '';
	if (!/^[A-Za-z0-9_-]+$/.test(id)) {
		return { ok: false, status: 400, errors: 'Provide a valid land ID.' };
	}

	let requestedData = null;
	if (requestType === 'update') {
		const district = typeof body.district === 'string' ? body.district.trim() : '';
		const tehsil = typeof body.tehsil === 'string' ? body.tehsil.trim() : '';
		const mauza = typeof body.mauza === 'string' ? body.mauza.trim() : '';
		const khatuni = typeof body.khatuni === 'string' ? body.khatuni.trim() : '';
		const size = Number(body.size);
		const price = Number(body.value);
		if (!district || !tehsil || !mauza || !khatuni ||
			!Number.isFinite(size) || size <= 0 || !Number.isFinite(price) || price <= 0) {
			return { ok: false, status: 400, errors: 'Provide a complete location, positive land size, and positive price.' };
		}
		requestedData = {
			district,
			tehsil,
			mauza,
			khatuni,
			land_size: String(size),
			land_price: String(price)
		};
	}

	const lands = await queryDatabase(
		'SELECT user_cnic, owner_username, verification_status FROM land_record WHERE land_id = ?',
		[id]
	);
	if (!lands.length) return { ok: false, status: 404, errors: 'Land record not found.' };
	if (String(lands[0].user_cnic) !== String(user.user_cnic) ||
		(lands[0].owner_username && lands[0].owner_username !== user.username)) {
		return { ok: false, status: 403, errors: 'You can only request changes to a parcel registered to your account.' };
	}
	if (Number(lands[0].verification_status) !== 1) {
		return { ok: false, status: 409, errors: 'Only published parcels can receive update or decommission requests.' };
	}

	const openCases = await queryDatabase(
		"SELECT case_id FROM property_transfer_cases WHERE land_id = ? AND status IN ('admin_review', 'seller_review', 'seller_sign', 'buyer_sign', 'patwari_sign')",
		[id]
	);
	const pendingTransfers = await queryDatabase(
		'SELECT transfer_id FROM transfer_requests WHERE land_id = ? AND status = 0',
		[id]
	);
	if (openCases.length || pendingTransfers.length) {
		return { ok: false, status: 409, errors: 'This parcel is locked while a transfer is in progress.' };
	}

	const existing = await queryDatabase(
		"SELECT request_id FROM land_change_requests WHERE land_id = ? AND status IN ('pending', 'processing', 'failed')",
		[id]
	);
	if (existing.length) {
		return { ok: false, status: 409, errors: 'A land change request is already pending or requires reconciliation.' };
	}

	const result = await queryDatabase('INSERT INTO land_change_requests SET ?', {
		land_id: id,
		requester_cnic: user.user_cnic,
		request_type: requestType,
		requested_data: requestedData ? JSON.stringify(requestedData) : null,
		status: 'pending'
	});
	await addWorkflowEvent('land', id, user, `${requestType}_change_requested`, {
		request_id: result.insertId
	});
	return {
		ok: true,
		status: 200,
		success: `Your ${requestType === 'update' ? 'update' : 'decommission'} request was sent to the Patwari for review.`
	};
}

async function queueTransferForUser(user, id, newOwner) {
	if (!/^[A-Za-z0-9_-]+$/.test(id) || !/^[A-Za-z0-9._-]+$/.test(newOwner)) {
		return { ok: false, status: 400, message: 'Provide a valid land ID and wallet identity.' };
	}

	const recipientRows = await queryDatabase(
		"SELECT user_cnic, username, role, is_verified FROM user WHERE username = ? AND role = 'creator'",
		[newOwner]
	);
	if (!recipientRows || recipientRows.length === 0) {
		return { ok: false, status: 404, message: `Recipient "${newOwner}" is not an active Citizen Creator account.` };
	}
	if (Number(recipientRows[0].is_verified) !== 1) {
		return { ok: false, status: 400, message: `Recipient "${newOwner}" is not active or has not been verified by Super Admin.` };
	}

	const patwari = isPatwariUser(user);
	const landRows = await queryDatabase(
		'SELECT user_cnic, owner_username, verification_status FROM land_record WHERE land_id = ?',
		[id]
	);
	if (!landRows || landRows.length === 0) {
		return { ok: false, status: 404, message: `Land record "${id}" was not found.` };
	}
	if (Number(landRows[0].verification_status) !== 1) {
		return { ok: false, status: 409, message: 'Only a land record verified by Super Admin can be transferred.' };
	}

	let currentOwner = user.username;
	let currentOwnerCnic = user.user_cnic;
	if (patwari) {
		currentOwner = String(landRows[0].owner_username || '').trim();
		currentOwnerCnic = String(landRows[0].user_cnic || '').trim();
		if (!currentOwner || !currentOwnerCnic) {
			return { ok: false, status: 409, message: 'The current owner is missing from the land record.' };
		}
		const ownerRows = await queryDatabase(
			"SELECT user_cnic FROM user WHERE user_cnic = ? AND username = ? AND role = 'creator' AND is_verified = 1",
			[currentOwnerCnic, currentOwner]
		);
		if (!ownerRows || ownerRows.length === 0) {
			return { ok: false, status: 409, message: 'The land record is not linked to an active Creator account.' };
		}
	} else if (String(landRows[0].user_cnic) !== String(user.user_cnic)) {
		return { ok: false, status: 403, message: 'You do not own this land record.' };
	} else if (landRows[0].owner_username && landRows[0].owner_username !== user.username) {
		return { ok: false, status: 409, message: 'The SQL owner does not match your account.' };
	}
	if (currentOwner === newOwner) {
		return { ok: false, status: 400, message: 'The new owner must be different from the current owner.' };
	}

	try {
		await withContract(user.username, async (contract, wallet) => {
			if (!await wallet.get(newOwner)) {
				const error = new Error(`Wallet identity ${newOwner} does not exist.`);
				error.statusCode = 404;
				throw error;
			}
			if (!await wallet.get(currentOwner)) {
				const error = new Error(`Current owner identity ${currentOwner} does not exist in the Fabric wallet.`);
				error.statusCode = 409;
				throw error;
			}
			const assetOwner = (await contract.evaluateTransaction('checkOwner', id)).toString();
			if (assetOwner !== currentOwner) {
				const error = new Error('The SQL owner does not match the current blockchain owner.');
				error.statusCode = 403;
				throw error;
			}
		});
	} catch (err) {
		if (err.statusCode) {
			return { ok: false, status: err.statusCode, message: err.message };
		}
		throw err;
	}

	const existingPending = await queryDatabase(
		'SELECT transfer_id FROM transfer_requests WHERE land_id = ? AND status = 0',
		[id]
	);
	if (existingPending && existingPending.length > 0) {
		return { ok: false, status: 409, message: `A transfer request for "${id}" is already pending Super Admin verification.` };
	}

	await queryDatabase('INSERT INTO transfer_requests SET ?', {
		land_id: id,
		current_owner: currentOwner,
		current_owner_cnic: currentOwnerCnic,
		new_owner: newOwner,
		status: 0
	});

	await queryDatabase(
		'UPDATE buyer_requests SET status = 3 WHERE land_id = ? AND seller_cnic = ? AND status = 0',
		[id, currentOwnerCnic]
	);
	return {
		ok: true,
		status: 200,
		message: 'Ownership transfer submitted! Pending Super Admin verification before execution on the blockchain.'
	};
}

router.post('/workflow/land-change/:requestId/decision', requirePatwari, async function (req, res) {
	const requestId = Number(req.params.requestId);
	const decision = String(req.body.decision || '');
	const actor = res.locals.currentUser;
	let claimed = false;
	try {
		await ensureAdminSchema();
		if (!Number.isInteger(requestId) || requestId < 1) return res.sendStatus(404);
		if (!['approve', 'reject'].includes(decision)) return res.status(400).send('Choose approve or reject.');
		const requests = await queryDatabase('SELECT * FROM land_change_requests WHERE request_id = ?', [requestId]);
		if (!requests.length || requests[0].status !== 'pending') {
			return res.status(409).send('This land change request is no longer awaiting review.');
		}
		const changeRequest = requests[0];
		const comment = String(req.body.comment || '').trim().slice(0, 500);
		if (decision === 'reject') {
			const result = await queryDatabase(
				"UPDATE land_change_requests SET status = 'rejected', reviewer_cnic = ?, reviewer_comment = ? WHERE request_id = ? AND status = 'pending'",
				[actor.user_cnic, comment, requestId]
			);
			if (result.affectedRows !== 1) return res.status(409).send('This request was already reviewed.');
			await addWorkflowEvent('land', changeRequest.land_id, actor, 'land_change_request_rejected', {
				request_id: requestId,
				request_type: changeRequest.request_type,
				comment
			});
			req.session.workflowFlash = `Request #${requestId} was rejected.`;
			return res.redirect('/patwari/dashboard');
		}

		const claim = await queryDatabase(
			"UPDATE land_change_requests SET status = 'processing', reviewer_cnic = ?, reviewer_comment = ? WHERE request_id = ? AND status = 'pending'",
			[actor.user_cnic, comment, requestId]
		);
		if (claim.affectedRows !== 1) return res.status(409).send('This request is already being reviewed.');
		claimed = true;

		const lands = await queryDatabase(
			'SELECT user_cnic, owner_username, verification_status FROM land_record WHERE land_id = ?',
			[changeRequest.land_id]
		);
		const ownerAccounts = lands.length ? await queryDatabase(
			"SELECT username, role, is_verified FROM user WHERE user_cnic = ?",
			[changeRequest.requester_cnic]
		) : [];
		if (!lands.length || Number(lands[0].verification_status) !== 1 ||
			String(lands[0].user_cnic) !== String(changeRequest.requester_cnic) ||
			!ownerAccounts.length || String(ownerAccounts[0].role).toLowerCase() !== 'creator' ||
			Number(ownerAccounts[0].is_verified) !== 1 ||
			(lands[0].owner_username && lands[0].owner_username !== ownerAccounts[0].username)) {
			await queryDatabase(
				"UPDATE land_change_requests SET status = 'failed', reviewer_comment = ? WHERE request_id = ? AND status = 'processing'",
				['Parcel is no longer published or owned by the requester; manual review required.', requestId]
			);
			return res.status(409).send('Parcel ownership or status changed. The request is marked for manual review.');
		}

		let result;
		if (changeRequest.request_type === 'update') {
			const data = JSON.parse(String(changeRequest.requested_data || '{}'));
			result = await updateLandRecordForUser(actor, {
				id: changeRequest.land_id,
				district: data.district,
				tehsil: data.tehsil,
				mauza: data.mauza,
				khatuni: data.khatuni,
				size: data.land_size,
				value: data.land_price
			}, requestId);
		} else if (changeRequest.request_type === 'delete') {
			result = await deleteLandRecordForUser(actor, { id: changeRequest.land_id }, requestId);
		} else {
			throw new Error(`Unsupported land change request type: ${changeRequest.request_type}`);
		}

		if (!result.ok) {
			await queryDatabase(
				"UPDATE land_change_requests SET status = 'pending', reviewer_cnic = NULL, reviewer_comment = ? WHERE request_id = ? AND status = 'processing'",
				[String(result.errors || 'Patwari review did not apply the requested change.').slice(0, 500), requestId]
			);
			claimed = false;
			req.session.workflowFlash = `Request #${requestId} was not applied: ${result.errors}`;
			return res.redirect('/patwari/dashboard');
		}

		const finalized = await queryDatabase(
			"UPDATE land_change_requests SET status = 'approved', reviewer_cnic = ?, reviewer_comment = ? WHERE request_id = ? AND status = 'processing'",
			[actor.user_cnic, comment, requestId]
		);
		if (finalized.affectedRows !== 1) throw new Error('Ledger change succeeded, but the request status could not be finalized; reconcile this record before retrying.');
		claimed = false;
		await addWorkflowEvent('land', changeRequest.land_id, actor, `land_${changeRequest.request_type}_request_approved`, {
			request_id: requestId,
			comment
		});
		req.session.workflowFlash = `Request #${requestId} approved and applied.`;
		return res.redirect('/patwari/dashboard');
	} catch (error) {
		console.error(`Patwari land change review failed for request ${requestId}:`, error);
		if (claimed) {
			try {
				await queryDatabase(
					"UPDATE land_change_requests SET status = 'failed', reviewer_comment = ? WHERE request_id = ? AND status = 'processing'",
					[`Processing failed; inspect SQL and Fabric state before retrying. ${error.message}`.slice(0, 500), requestId]
				);
			} catch (recordError) {
				console.error(`Could not record failure state for land change request ${requestId}:`, recordError);
			}
		}
		req.session.workflowFlash = `Could not complete request #${requestId}. Check the parcel and ledger before retrying.`;
		return res.redirect('/patwari/dashboard');
	}
});

// ============================================================================
// CITIZEN ("AAM USER") DASHBOARD & VIEWS
// ============================================================================

router.get('/user/dashboard', requireCitizen, async function (req, res) {
	try {
		await ensureAdminSchema();
		const user = res.locals.currentUser;
		const myLands = await queryDatabase(
			'SELECT land_id, user_cnic, owner_username, district, tehsil, mauza, khatuni, land_size, land_price, description, verification_status, created_at FROM land_record WHERE user_cnic = ? ORDER BY created_at DESC',
			[user.user_cnic]
		);
		const landChangeRequests = await queryDatabase(
			'SELECT request_id, land_id, request_type, status, reviewer_comment, created_at, updated_at FROM land_change_requests WHERE requester_cnic = ? ORDER BY created_at DESC LIMIT 10',
			[user.user_cnic]
		);
		const sentRequests = await queryDatabase(
			`SELECT ptc.case_id, ptc.land_id, ptc.status, lr.district, lr.tehsil, lr.mauza,
				seller.username AS seller
			FROM property_transfer_cases ptc
			LEFT JOIN land_record lr ON lr.land_id = ptc.land_id
			LEFT JOIN user seller ON seller.user_cnic = ptc.seller_cnic
			WHERE ptc.buyer_cnic = ? ORDER BY ptc.case_id DESC`,
			[user.user_cnic]
		);
		const receivedRequests = await queryDatabase(
			`SELECT ptc.case_id, ptc.land_id, ptc.status, lr.district, lr.tehsil, lr.mauza,
				CASE WHEN ptc.status = 'admin_review' THEN 'Anonymous requester' ELSE buyer.username END AS buyer
			FROM property_transfer_cases ptc
			LEFT JOIN land_record lr ON lr.land_id = ptc.land_id
			LEFT JOIN user buyer ON buyer.user_cnic = ptc.buyer_cnic
			WHERE ptc.seller_cnic = ? AND ptc.status NOT IN ('admin_rejected', 'seller_rejected', 'completed')
			ORDER BY ptc.case_id DESC`,
			[user.user_cnic]
		);
		const verifiedTotals = await queryDatabase('SELECT COUNT(*) AS cnt FROM land_record WHERE verification_status = 1', []);
		const registryTotal = verifiedTotals && verifiedTotals[0] ? Number(verifiedTotals[0].cnt) : 0;

		return res.render('user_dashboard', {
			user,
			myLands: myLands || [],
			landChangeRequests: landChangeRequests || [],
			sentRequests: sentRequests || [],
			receivedRequests: receivedRequests || [],
			registryTotal,
			errors: {},
			success: {}
		});
	} catch (error) {
		console.error('Citizen dashboard failed:', error);
		return res.status(500).render('user_dashboard', {
			user: res.locals.currentUser,
			myLands: [],
			landChangeRequests: [],
			sentRequests: [],
			receivedRequests: [],
			registryTotal: 0,
			errors: 'Could not load your Citizen Dashboard.',
			success: {}
		});
	}
});

router.get('/patwari/dashboard', requirePatwari, async function (req, res) {
	try {
		await ensureAdminSchema();
		const user = res.locals.currentUser;
		const data = await fetchRegistryAssets(user.username);
		const pendingLandReviews = await queryDatabase(
			`SELECT lr.land_id, lr.user_cnic, lr.owner_username, lr.district, lr.tehsil, lr.mauza,
				lr.khatuni, lr.land_size, lr.land_price, lr.description, lr.created_at,
				(SELECT COUNT(*) FROM workflow_files wf WHERE wf.land_id = lr.land_id AND wf.file_kind = 'land_photo') AS photo_count
			FROM land_record lr WHERE lr.verification_status = 3 ORDER BY lr.created_at`,
			[]
		);
		const pendingTransferCases = await queryDatabase(
			`SELECT ptc.case_id, ptc.land_id, ptc.created_at, seller.username AS seller_username,
				buyer.username AS buyer_username, lr.district, lr.tehsil, lr.mauza, lr.khatuni
			FROM property_transfer_cases ptc
			JOIN user seller ON seller.user_cnic = ptc.seller_cnic
			JOIN user buyer ON buyer.user_cnic = ptc.buyer_cnic
			JOIN land_record lr ON lr.land_id = ptc.land_id
			WHERE ptc.status = 'patwari_sign' ORDER BY ptc.created_at`,
			[]
		);
		const changeRequestRows = await queryDatabase(
			`SELECT lcr.*, requester.username AS requester_username, lr.owner_username, lr.district, lr.tehsil,
				lr.mauza, lr.khatuni, lr.land_size, lr.land_price
			FROM land_change_requests lcr
			JOIN user requester ON requester.user_cnic = lcr.requester_cnic
			JOIN land_record lr ON lr.land_id = lcr.land_id
			WHERE lcr.status = 'pending' ORDER BY lcr.created_at`,
			[]
		);
		const pendingLandChangeRequests = changeRequestRows.map((request) => {
			let requestedData = null;
			if (request.requested_data) {
				try {
					requestedData = JSON.parse(request.requested_data);
				} catch (parseError) {
					console.error(`Invalid requested data in land change request ${request.request_id}:`, parseError);
				}
			}
			return Object.assign({}, request, { requestedData });
		});
		return res.render('patwari', {
			user,
			label: data.label,
			values: data.values,
			dataSource: data.source,
			pendingLandReviews: pendingLandReviews || [],
			pendingTransferCases: pendingTransferCases || [],
			pendingLandChangeRequests,
			workflowFlash: req.session.workflowFlash || {},
			errors: {},
			success: {}
		});
	} catch (error) {
		console.error('Patwari dashboard failed:', error);
		return res.status(500).render('patwari', {
			user: res.locals.currentUser,
			label: [],
			values: [],
			dataSource: 'unavailable',
			pendingLandReviews: [],
			pendingTransferCases: [],
			pendingLandChangeRequests: [],
			workflowFlash: {},
			errors: 'Could not load the land registry. Please try again later.',
			success: {}
		});
	} finally {
		delete req.session.workflowFlash;
	}
});

router.get('/display', requireCitizen, async function (req, res) {
	try {
		await ensureAdminSchema();
		const user = res.locals.currentUser;
		const data = await fetchRegistryAssets(user.username);
		const completedTransfers = await queryDatabase(
			`SELECT ptc.case_id, ptc.land_id, ptc.updated_at, seller.username AS seller_username,
				buyer.username AS buyer_username, lr.district, lr.tehsil, lr.mauza, lr.khatuni
			FROM property_transfer_cases ptc
			LEFT JOIN user seller ON seller.user_cnic = ptc.seller_cnic
			LEFT JOIN user buyer ON buyer.user_cnic = ptc.buyer_cnic
			LEFT JOIN land_record lr ON lr.land_id = ptc.land_id
			WHERE ptc.status = 'completed' ORDER BY ptc.updated_at DESC LIMIT 10`,
			[]
		);
		return res.render('display', {
			label: data.label,
			values: data.values,
			dataSource: data.source,
			completedTransfers: completedTransfers || [],
			errors: {},
			success: {}
		});
	} catch (error) {
		console.error('Failed to load display registry:', error);
		return res.status(500).render('display', {
			label: [],
			values: [],
			dataSource: 'unavailable',
			completedTransfers: [],
			errors: 'Could not load land registry records.',
			success: {}
		});
	}
});

router.get('/insert_form', requireLandRegistrar, async function (req, res) {
	try {
		await ensureAdminSchema();
		const eligibleOwners = isPatwariUser(res.locals.currentUser)
			? await queryDatabase("SELECT user_cnic, username FROM user WHERE role = 'creator' AND is_verified = 1 ORDER BY username", [])
			: [];
		return res.render('insert_form', {
			eligibleOwners,
			errors: {},
			success: {}
		});
	} catch (error) {
		console.error('Failed to load land registration form:', error);
		return res.status(503).render('insert_form', {
			eligibleOwners: [],
			errors: 'Could not load eligible land owners. Please try again later.',
			success: {}
		});
	}
});

router.get('/update_form', requireLandRegistrar, async function (req, res) {
	try {
		await ensureAdminSchema();
		const user = res.locals.currentUser;
		const id = String(req.query.id || '').trim();
		let landRecord = null;
		if (id) {
			const rows = await queryDatabase('SELECT * FROM land_record WHERE land_id = ?', [id]);
			if (!rows.length) return res.sendStatus(404);
			landRecord = rows[0];
			if (!isPatwariUser(user) && String(landRecord.user_cnic) !== String(user.user_cnic)) return res.sendStatus(403);
			if (Number(landRecord.verification_status) !== 1) return res.status(409).send('Only published parcels can be updated.');
		}
		return res.render('update_form', {
			isPatwari: isPatwariUser(user),
			landRecord,
			errors: {},
			success: {}
		});
	} catch (error) {
		console.error('Failed to load land update form:', error);
		return res.status(500).render('update_form', {
			isPatwari: isPatwariUser(res.locals.currentUser),
			landRecord: null,
			errors: 'Could not load the parcel for update.',
			success: {}
		});
	}
});

router.get('/delete_form', requireLandRegistrar, async function (req, res) {
	try {
		await ensureAdminSchema();
		const user = res.locals.currentUser;
		const id = String(req.query.id || '').trim();
		let landRecord = null;
		if (id) {
			const rows = await queryDatabase('SELECT * FROM land_record WHERE land_id = ?', [id]);
			if (!rows.length) return res.sendStatus(404);
			landRecord = rows[0];
			if (!isPatwariUser(user) && String(landRecord.user_cnic) !== String(user.user_cnic)) return res.sendStatus(403);
			if (Number(landRecord.verification_status) !== 1) return res.status(409).send('Only published parcels can be decommissioned.');
		}
		return res.render('delete_form', {
			isPatwari: isPatwariUser(user),
			landRecord,
			errors: {},
			success: {}
		});
	} catch (error) {
		console.error('Failed to load land decommission form:', error);
		return res.status(500).render('delete_form', {
			isPatwari: isPatwariUser(res.locals.currentUser),
			landRecord: null,
			errors: 'Could not load the parcel for decommission.',
			success: {}
		});
	}
});

router.post('/update_asset', requireLandRegistrar, async function (req, res) {
	try {
		await ensureAdminSchema();
		const user = res.locals.currentUser;
		const result = isPatwariUser(user)
			? await updateLandRecordForUser(user, req.body)
			: await submitLandChangeRequest(user, 'update', req.body);
		return res.status(result.status).render('update_form', {
			isPatwari: isPatwariUser(user),
			landRecord: {
				land_id: req.body.id,
				district: req.body.district,
				tehsil: req.body.tehsil,
				mauza: req.body.mauza,
				khatuni: req.body.khatuni,
				land_size: req.body.size,
				land_price: req.body.value
			},
			errors: result.ok ? {} : result.errors,
			success: result.ok ? result.success : {}
		});
	} catch (error) {
		console.error(`Failed to update land record: ${error.message}`);
		return res.status(error.statusCode || 500).render('update_form', {
			errors: error.statusCode ? error.message : 'Could not update the land record.',
			success: {}
		});
	}
});

router.post('/delete_asset', requireLandRegistrar, async function (req, res) {
	try {
		await ensureAdminSchema();
		const user = res.locals.currentUser;
		const result = isPatwariUser(user)
			? await deleteLandRecordForUser(user, req.body)
			: await submitLandChangeRequest(user, 'delete', req.body);
		return res.status(result.status).render('delete_form', {
			isPatwari: isPatwariUser(user),
			landRecord: { land_id: req.body.id },
			errors: result.ok ? {} : result.errors,
			success: result.ok ? result.success : {}
		});
	} catch (error) {
		console.error(`Failed to delete land record: ${error.message}`);
		return res.status(error.statusCode || 500).render('delete_form', {
			errors: error.statusCode ? error.message : 'Could not delete the land record.',
			success: {}
		});
	}
});

// Server-side validations & Admin Verification Queueing
router.post('/create_asset', requireLandRegistrar, function (req, res) {
	landUpload(req, res, async function (uploadError) {
		const user = res.locals.currentUser;
		let eligibleOwners = [];
		try {
			await ensureAdminSchema();
			if (isPatwariUser(user)) {
				eligibleOwners = await queryDatabase("SELECT user_cnic, username FROM user WHERE role = 'creator' AND is_verified = 1 ORDER BY username", []);
			}
			if (uploadError) {
				cleanupUploadedFiles(req.files || {});
				return res.status(400).render('insert_form', {
					eligibleOwners,
					errors: uploadError.message,
					success: {}
				});
			}
			const files = req.files || {};
			const result = await submitLandRecordForUser(user, req.body, files);
			if (!result.ok) cleanupUploadedFiles(files);
			return res.status(result.status).render('insert_form', {
				eligibleOwners,
				errors: result.ok ? {} : result.errors,
				success: result.ok ? result.success : {}
			});
		} catch (error) {
			cleanupUploadedFiles(req.files || {});
			console.error('Failed to queue land record:', error);
			return res.status(500).render('insert_form', {
				eligibleOwners,
				errors: 'Could not submit land record for verification.',
				success: {}
			});
		}
	});
});

router.get('/search_form', requireAuthenticatedAppUser, function (req, res) {
	res.render('search_form', {
		errors: {}
	});
});

router.post('/search_asset', requireAuthenticatedAppUser, async function (req, res) {
	const id = String(req.body.id || '').trim();
	if (!id) {
		return res.status(400).render('search_form', {
			errors: ['Asset ID must be provided']
		});
	}

	try {
		await ensureAdminSchema();
		const user = res.locals.currentUser;
		const found = await fetchAssetById(user.username, id);
		const landRows = await queryDatabase(
			'SELECT land_id, user_cnic, district, tehsil, mauza, khatuni, land_size, land_price, description FROM land_record WHERE land_id = ? AND verification_status = 1',
			[id]
		);
		const landFiles = await queryDatabase(
			"SELECT file_id, file_kind, original_name, sha256 FROM workflow_files WHERE land_id = ? AND file_kind IN ('land_photo', 'land_deed') ORDER BY file_id",
			[id]
		);
		return res.render('search_result', {
			label: found.label,
			values: found.values,
			landId: id,
			landDetails: landRows[0] || null,
			landFiles: landFiles || []
		});
	} catch (error) {
		console.error('Search asset failed:', error.message);
		return res.status(404).render('search_form', {
			errors: `Asset ${id} does not exist or could not be retrieved.`
		});
	}
});

router.get('/update_owner_form', requireLandRegistrar, function (req, res) {
	res.render('update_owner_form', {
		errors: {},
		success: {}
	});
});

router.post('/update_owner', requireLandRegistrar, function (req, res) {
	const message = 'Direct ownership transfers are disabled. Use a buyer purchase request followed by the signed Super Admin → seller → buyer → Patwari workflow.';
	if (wantsJsonResponse(req)) return res.status(410).json({ response: 'error', message });
	return res.status(410).render('update_owner_form', { errors: message, success: {} });
});

router.post('/update_owner_legacy', function (req, res) {
	return res.sendStatus(410);
});

router.get('/register_user_form', function (req, res) {
	res.render('register_user_form', {
		errors: {},
		success: {}
	});
});

router.post('/register_user', async function (req, res) {
	const userId = String(req.body.userId || '').trim();
	const userCnic = String(req.body.cnic || '').replace(/\D/g, '');
	const userEmail = String(req.body.email || '').trim() || null;
	const userMobile = String(req.body.mobile || '').replace(/\D/g, '') || null;
	const userPassword = String(req.body.password || '');
	const requestedRole = String(req.body.role || '').trim().toLowerCase();

	if (requestedRole === 'patwari' || /^patwari$/i.test(userId) || /^(super)?admin$/i.test(userId)) {
		return res.status(403).render('register_user_form', {
			errors: 'Patwari and Admin accounts cannot be self-registered. Only the Super Admin can create or control Patwari accounts.',
			success: {}
		});
	}

	const errors = [];
	if (!/^[A-Za-z0-9._-]{3,50}$/.test(userId)) {
		errors.push('Valid User ID (3-50 letters/numbers) must be provided.');
	}
	if (!/^\d{13}$/.test(userCnic)) {
		errors.push('A valid 13-digit CNIC must be provided.');
	}
	if (!['creator', 'reader'].includes(requestedRole)) {
		errors.push('A valid citizen role (creator or reader) must be selected.');
	}
	if (userPassword.length < 8) {
		errors.push('Password must be at least 8 characters long.');
	}

	if (errors.length > 0) {
		return res.status(400).render('register_user_form', {
			errors,
			success: {}
		});
	}

	try {
		await ensureAdminSchema();
		const existing = await queryDatabase(
			'SELECT user_cnic, username FROM user WHERE user_cnic = ? OR LOWER(username) = LOWER(?)',
			[userCnic, userId]
		);
		if (existing && existing.length > 0) {
			return res.status(409).render('register_user_form', {
				errors: 'An account with this CNIC or User ID already exists.',
				success: {}
			});
		}

		let privateKey = null;
		try {
			const { Wallets } = require('fabric-network');
			const FabricCAServices = require('fabric-ca-client');
			const path = require('path');
			const { buildCAClient, registerAndEnrollUser, enrollAdmin } = require('../../test-application/javascript/CAUtil.js');
			const { buildCCPOrg1, buildWallet } = require('../../test-application/javascript/AppUtil.js');

			const walletPath = path.join(__dirname, 'wallet');
			const ccp = buildCCPOrg1();
			const caClient = buildCAClient(FabricCAServices, ccp, 'ca.org1.example.com');
			const wallet = await buildWallet(Wallets, walletPath);
			await enrollAdmin(caClient, wallet, 'Org1MSP');
			const existingIdentity = await wallet.get(userId);
			if (!existingIdentity) {
				await registerAndEnrollUser(caClient, wallet, 'Org1MSP', userId, 'org1.department1', requestedRole, req.body.username, userCnic, userEmail, userMobile);
			}
			const enrolledIdentity = await wallet.get(userId);
			privateKey = extractWalletPrivateKey(enrolledIdentity);
		} catch (caErr) {
			console.warn('Fabric CA unavailable during citizen registration, using pending key:', caErr.message);
		}

		if (!privateKey) {
			privateKey = `pending-ca-${crypto.randomBytes(16).toString('hex')}`;
		}

		await queryDatabase('INSERT INTO user SET ?', {
			private_key: privateKey,
			username: userId,
			user_cnic: userCnic,
			email: userEmail,
			mobile: userMobile,
			role: requestedRole,
			password: hashPassword(userPassword),
			is_verified: 0
		});

		return res.render('register_new_user_form', {
			errors: {},
			success: 'Registration submitted! Your account is pending Super Admin verification before you can log in.'
		});
	} catch (error) {
		console.error('Citizen registration failed:', error);
		return res.status(500).render('register_user_form', {
			errors: 'Could not complete registration. Please verify your details and try again.',
			success: {}
		});
	}
});

router.get('/register_new_user_form', function (req, res) {
	return res.render('register_new_user_form', {
		errors: {},
		success: 'Registration submitted! Your account is pending Super Admin verification before you can log in.'
	});
});

router.get('/asset_history_form', requireAuthenticatedAppUser, function (req, res) {
	res.render('asset_history_form', {
		errors: {}
	});
});

router.post('/history', requireAuthenticatedAppUser, async function (req, res) {
	const id = String(req.body.id || '').trim();
	if (!id) {
		return res.status(400).render('asset_history_form', {
			errors: ['Asset ID must be provided']
		});
	}

	try {
		await ensureAdminSchema();
		const user = res.locals.currentUser;
		const hist = await fetchAssetHistory(user.username, id);
		return res.render('history', {
			label: hist.label,
			values: hist.values
		});
	} catch (error) {
		console.error(`Failed to load asset history for ${id}:`, error.message);
		return res.status(404).render('asset_history_form', {
			errors: `Could not retrieve blockchain provenance history for "${id}".`
		});
	}
});

router.get('/login_form', function (req, res) {
	res.render('login_form', {
		errors: {}
	});



});
router.post('/login_form', function (req, res) {
	req.session.userid = undefined;
	let errors = [];
	if (!req.body.cnic) {
		errors.push('User cnic must be provided');
	}
	if (!req.body.pw) {
		errors.push('Password must be provided');
	}
	if (errors.length > 0) {
		res.render('login_form', {
			errors: errors
		});
	}
	else {
		'use strict';

		const { Gateway, Wallets } = require('fabric-network');
		const FabricCAServices = require('fabric-ca-client');
		const path = require('path');
		const { buildCAClient, registerAndEnrollUser, enrollAdmin } = require('../../test-application/javascript/CAUtil.js');
		const { buildCCPOrg1, buildWallet } = require('../../test-application/javascript/AppUtil.js');

		const channelName = 'mychannel';
		const chaincodeName = 'basic';
		const mspOrg1 = 'Org1MSP';
		const walletPath = path.join(__dirname, 'wallet');
		const mysql = require('mysql');

		const UserCnic = req.body.cnic;
		const UserPassword = req.body.pw;

		function errorDisplay() {
			res.render('login_form', {
				errors: 'You have provided an invalid password'
			});
		}


		function prettyJSONString(inputString) {
			return JSON.stringify(JSON.parse(inputString), null, 2);
		}

		async function main() {
			try {
				// build an in memory object with the network configuration (also known as a connection profile)
				const ccp = buildCCPOrg1();

				// build an instance of the fabric ca services client based on
				// the information in the network configuration
				const caClient = buildCAClient(FabricCAServices, ccp, 'ca.org1.example.com');

				// setup the wallet to hold the credentials of the application user
				const wallet = await buildWallet(Wallets, walletPath);

				// in a real application this would be done on an administrative flow, and only once
				await enrollAdmin(caClient, wallet, mspOrg1);

				// in a real application this would be done only when a new user was required to be added
				// and would be part of an administrative flow
				//await registerAndEnrollUser(caClient, wallet, mspOrg1, org1UserId, 'org1.department1');

				// Create a new gateway instance for interacting with the fabric network.
				// In a real application this would be done as the backend server session is setup for
				// a user that has been verified.
				const gateway = new Gateway();
				//Create Connections

				const db = mysql.createConnection({
					host: 'localhost',
					user: 'root',
					password: '',
					database: 'test',
				});
				// connect to database
				db.connect((err) => {
					if (err) {
						console.log(err);
					}
					console.log('Connection done');
				});
				await ensureAdminSchema();
				db.connect(function (err) {
					let sql = 'SELECT * FROM user WHERE user_cnic = ?';
					let query = db.query(sql, [UserCnic], async (err, result) => {
						if (err) {
							console.log("Data Not Found");
							await errorDisplay();
							return;
						}
						// console.log(result);
						const fetchedResult = result;
						if (!fetchedResult || fetchedResult.length === 0) {
							await errorDisplay();
							return;
						}

						const org1UserId = fetchedResult[0].username;
						const userRole = String(fetchedResult[0].role || 'creator').trim().toLowerCase();
						const private_key = fetchedResult[0].private_key;

						if (verifyPassword(UserPassword, fetchedResult[0].password)) {
							const verifiedFlag = Number(fetchedResult[0].is_verified);
							if (verifiedFlag !== 1) {
								return res.status(403).render('login_form', {
									errors: verifiedFlag === 0
										? 'Your account is pending Super Admin verification. Please wait for approval before logging in.'
										: 'Your account is not active. Please contact the Super Admin.'
								});
							}
							// Call a function or perform actions that rely on the fetched data
							// eslint-disable-next-line no-use-before-define
							if (userRole === 'patwari') {
								try {
									const userIdentity = await wallet.get(org1UserId);
									if (!userIdentity) {
										console.log(`An identity for the user ${org1UserId} does not exist in the wallet`);
										res.render('login_form', {
											errors: 'An identity for the user ' + org1UserId + ' does not exist in the wallet'
										});
										return;
									}
									// Take hash between -----PRIVATE KEY----- and ---END PRIVATE KEY---
									// Press ctrl+f and remove \r\n from the hash and use it as password
									if (userIdentity && userIdentity.type === 'X.509') {
										const pk1 = userIdentity.credentials.privateKey.substr(27, 66);
										const pk2 = userIdentity.credentials.privateKey.substr(95, 64);
										const pk3 = userIdentity.credentials.privateKey.substr(161, 56);
										const privateKey = pk1.trim() + pk2.trim() + pk3.trim();
										if (private_key != privateKey) {
											res.render('login_form', {
												errors: 'You have provided an invalid password'
											});
											return;
										}
									}
									req.session.userid = UserCnic;
									// setup the gateway instance
									// The user will now be able to create connections to the fabric network and be able to
									// submit transactions and query. All transactions submitted by this gateway will be
									// signed by this user using the credentials stored in the wallet.
									await gateway.connect(ccp, {
										wallet,
										identity: org1UserId,
										discovery: { enabled: true, asLocalhost: true } // using asLocalhost as this gateway is using a fabric network deployed locally
									});

									// Build a network instance based on the channel where the smart contract is deployed
									const network = await gateway.getNetwork(channelName);

									// Get the contract from the network.
									const contract = network.getContract(chaincodeName);

									// Initialize a set of asset data on the channel using the chaincode 'InitLedger' function.
									// This type of transaction would only be run once by an application the first time it was started after it
									// is deployed the first time. Any updates to the chaincode deployed later would likely not need to run
									// an "init" type function.
									// Comment out this line after first execution and restart server.
									let assetsExist = await contract.evaluateTransaction('AssetExists', 'asset1');
									// add initial assets only when they do not exist
									if (assetsExist == 'false') {
										await contract.submitTransaction('InitLedger');
										console.log('*** Result: committed');
									}
									// Let's try a query type operation (function).
									// This will be sent to just one peer and the results will be shown.
									console.log('\n--> Evaluate Transaction: GetAllAssets, function returns all the current assets on the ledger');
									let result = await contract.evaluateTransaction('GetAllAssets');
									console.log(`*** Result: ${prettyJSONString(result.toString())}`);

									let data = result.toString();
									let data2 = [];
									let label = [];
									let values = [];
									// remove {} [] ""
									for (var i = 0; i < data.length; i++) {
										if (data[i] != '{' && data[i] != '}' && data[i] != '{' && data[i] != '"' && data[i] != '[' && data[i] != ']') {
											data2.push(data[i]);
										}
									}
									// Get Labels (Key, make, model, colour, owner)
									let string;
									let j;
									for (var i = 0; i < data2.length; i++) {
										string = '';
										if (i == 0 || data2[i] == ',') {
											// Eliminite the word 'Record'
											if (data2[i + 1] == 'R' && data2[i + 2] == 'e' && data2[i + 3] == 'c' && data2[i + 4] == 'o' && data2[i + 5] == 'r' && data2[i + 6] == 'd') {
												i += 7;
											}
											if (i == 0) {
												j = i;
											}
											else {
												j = i + 1;
											}
											while (data2[j] != ':') {
												string += data2[j];
												j++;
											}
											label.push(string);
											i = --j;
										}
									}
									// Get Values (CAR0, Toyota, Prius, blue, Tomoko)
									for (var i = 0; i < data2.length; i++) {
										string = '';
										if (data2[i] == ':') {
											j = i + 1;
											while (data2[j] != ',') {
												if (j == data2.length - 1) {
													string += data2[j];
													break;
												}
												string += data2[j];
												j++;
											}
											if (string != '') {
												values.push(string);
											}
											i = --j;
										}
									}
									// Call display.ejs from the view folder to display all assets
									// res.render('display', { layout: false });

									return res.redirect('/patwari/dashboard');

								} finally {
									// Disconnect from the gateway when the application is closing
									// This will close all connections to the network
									gateway.disconnect();
								}


							} else {
								// eslint-disable-next-line no-use-before-define
								await validation(org1UserId, private_key);
							}

						} else {
							// eslint-disable-next-line no-use-before-define
							await errorDisplay();

						}

					});
				});
				async function validation(org1UserId, private_key) {
					try {
						const userIdentity = await wallet.get(org1UserId);
						if (!userIdentity) {
							console.log(`An identity for the user ${org1UserId} does not exist in the wallet`);
							res.render('login_form', {
								errors: 'An identity for the user ' + org1UserId + ' does not exist in the wallet'
							});
							return;
						}
						// Take hash between -----PRIVATE KEY----- and ---END PRIVATE KEY---
						// Press ctrl+f and remove \r\n from the hash and use it as password
						if (userIdentity && userIdentity.type === 'X.509') {
							const pk1 = userIdentity.credentials.privateKey.substr(27, 66);
							const pk2 = userIdentity.credentials.privateKey.substr(95, 64);
							const pk3 = userIdentity.credentials.privateKey.substr(161, 56);
							const privateKey = pk1.trim() + pk2.trim() + pk3.trim();
							if (private_key != privateKey) {
								res.render('login_form', {
									errors: 'You have provided an invalid password'
								});
								return;
							}
						}
						req.session.userid = UserCnic;
						// setup the gateway instance
						// The user will now be able to create connections to the fabric network and be able to
						// submit transactions and query. All transactions submitted by this gateway will be
						// signed by this user using the credentials stored in the wallet.
						await gateway.connect(ccp, {
							wallet,
							identity: org1UserId,
							discovery: { enabled: true, asLocalhost: true } // using asLocalhost as this gateway is using a fabric network deployed locally
						});

						// Build a network instance based on the channel where the smart contract is deployed
						const network = await gateway.getNetwork(channelName);

						// Get the contract from the network.
						const contract = network.getContract(chaincodeName);

						// Initialize a set of asset data on the channel using the chaincode 'InitLedger' function.
						// This type of transaction would only be run once by an application the first time it was started after it
						// is deployed the first time. Any updates to the chaincode deployed later would likely not need to run
						// an "init" type function.
						// Comment out this line after first execution and restart server.
						let assetsExist = await contract.evaluateTransaction('AssetExists', 'asset1');
						// add initial assets only when they do not exist
						if (assetsExist == 'false') {
							await contract.submitTransaction('InitLedger');
							console.log('*** Result: committed');
						}
						// Let's try a query type operation (function).
						// This will be sent to just one peer and the results will be shown.
						console.log('\n--> Evaluate Transaction: GetAllAssets, function returns all the current assets on the ledger');
						let result = await contract.evaluateTransaction('GetAllAssets');
						console.log(`*** Result: ${prettyJSONString(result.toString())}`);

						let data = result.toString();
						let data2 = [];
						let label = [];
						let values = [];
						// remove {} [] ""
						for (var i = 0; i < data.length; i++) {
							if (data[i] != '{' && data[i] != '}' && data[i] != '{' && data[i] != '"' && data[i] != '[' && data[i] != ']') {
								data2.push(data[i]);
							}
						}
						// Get Labels (Key, make, model, colour, owner)
						let string;
						let j;
						for (var i = 0; i < data2.length; i++) {
							string = '';
							if (i == 0 || data2[i] == ',') {
								// Eliminite the word 'Record'
								if (data2[i + 1] == 'R' && data2[i + 2] == 'e' && data2[i + 3] == 'c' && data2[i + 4] == 'o' && data2[i + 5] == 'r' && data2[i + 6] == 'd') {
									i += 7;
								}
								if (i == 0) {
									j = i;
								}
								else {
									j = i + 1;
								}
								while (data2[j] != ':') {
									string += data2[j];
									j++;
								}
								label.push(string);
								i = --j;
							}
						}
						// Get Values (CAR0, Toyota, Prius, blue, Tomoko)
						for (var i = 0; i < data2.length; i++) {
							string = '';
							if (data2[i] == ':') {
								j = i + 1;
								while (data2[j] != ',') {
									if (j == data2.length - 1) {
										string += data2[j];
										break;
									}
									string += data2[j];
									j++;
								}
								if (string != '') {
									values.push(string);
								}
								i = --j;
							}
						}
						// Call display.ejs from the view folder to display all assets
						// res.render('display', { layout: false });

						return res.redirect('/user/dashboard');

					} finally {
						// Disconnect from the gateway when the application is closing
						// This will close all connections to the network
						gateway.disconnect();
					}
				}
			} catch (error) {
				console.error(`******** FAILED to run the application: ${error}`);
			}
		}
		main();
	}
});





router.get('/patwari', requirePatwari, function (req, res) {
	return res.redirect('/patwari/dashboard');
});

// router.get('/requested_lands', function (req, res) {
// 	res.render('requested_lands', {
// 		errors: {}
// 	});
// });

router.get('/requested_lands', requireCitizen, async function (req, res) {
	try {
		const user = await getSessionUser(req);
		const rows = await queryDatabase(
			`SELECT ptc.case_id, ptc.land_id, ptc.status, lr.district, lr.tehsil, lr.mauza, lr.khatuni,
				seller.username AS seller
			FROM property_transfer_cases ptc
			LEFT JOIN land_record lr ON lr.land_id = ptc.land_id
			LEFT JOIN user seller ON seller.user_cnic = ptc.seller_cnic
			WHERE ptc.buyer_cnic = ? ORDER BY ptc.case_id DESC`,
			[user.user_cnic]
		);
		const requestsData = rows.map((row) => ({
			caseId: row.case_id,
			seller: row.seller || 'Unknown seller',
			landId: row.land_id,
			address: [row.khatuni, row.mauza, row.tehsil, row.district, 'Punjab', 'Pakistan'].filter(Boolean).join(' '),
			status: ({
				admin_review: 'Pending Super Admin review',
				seller_review: 'Waiting for seller decision',
				seller_sign: 'Waiting for seller signature',
				buyer_sign: 'Waiting for your signature — Inteqal pending',
				patwari_sign: 'Waiting for Patwari — Inteqal pending',
				completed: 'Inteqal completed on demo ledger',
				admin_rejected: 'Declined by Super Admin',
				seller_rejected: 'Declined by seller'
			})[row.status] || 'Unknown'
		}));
		return res.render('requested_lands', { errors: {}, requestsData });
	} catch (error) {
		console.error(`Failed to load purchase requests: ${error.message}`);
		return res.status(500).render('requested_lands', {
			errors: 'Could not load purchase requests.',
			requestsData: []
		});
	}
});

router.get('/received_lands', requireCitizen, async function (req, res) {
	try {
		const user = await getSessionUser(req);
		const rows = await queryDatabase(
			`SELECT ptc.case_id, ptc.land_id, ptc.status, lr.district, lr.tehsil, lr.mauza, lr.khatuni,
				CASE WHEN ptc.status = 'admin_review' THEN 'Anonymous requester' ELSE buyer.username END AS buyer
			FROM property_transfer_cases ptc
			LEFT JOIN land_record lr ON lr.land_id = ptc.land_id
			LEFT JOIN user buyer ON buyer.user_cnic = ptc.buyer_cnic
			WHERE ptc.seller_cnic = ? AND ptc.status NOT IN ('admin_rejected', 'seller_rejected', 'completed')
			ORDER BY ptc.case_id DESC`,
			[user.user_cnic]
		);
		const requestsData = rows.map((row) => ({
			caseId: row.case_id,
			buyer: row.buyer || 'Unknown buyer',
			landId: row.land_id,
			address: [row.khatuni, row.mauza, row.tehsil, row.district, 'Punjab', 'Pakistan'].filter(Boolean).join(' '),
			status: row.status
		}));
		return res.render('purchase_inbox', { errors: {}, requestsData });
	} catch (error) {
		console.error(`Failed to load incoming requests: ${error.message}`);
		return res.status(500).render('purchase_inbox', {
			errors: 'Could not load incoming requests.',
			requestsData: []
		});
	}
});




router.post('/land_request', requireCitizen, async function (req, res) {
	const landId = typeof req.body.id === 'string' ? req.body.id.trim() : '';
	try {
		await ensureAdminSchema();
		const buyer = await getSessionUser(req);
		if (String(buyer.role).toLowerCase() !== 'creator') {
			return res.status(403).json({ success: false, message: 'Only active Creator accounts may submit purchase requests.' });
		}
		if (!/^[A-Za-z0-9_-]+$/.test(landId)) {
			return res.status(400).json({ success: false, message: 'A valid land ID must be provided.' });
		}
		const lands = await queryDatabase('SELECT * FROM land_record WHERE land_id = ? AND verification_status = 1', [landId]);
		if (!lands.length) return res.status(404).json({ success: false, message: 'Verified land record not found.' });
		const land = lands[0];
		const sellers = await queryDatabase(
			"SELECT user_cnic, username FROM user WHERE user_cnic = ? AND username = ? AND role = 'creator' AND is_verified = 1",
			[land.user_cnic, land.owner_username]
		);
		if (!sellers.length) return res.status(409).json({ success: false, message: 'The current registered owner is not an active Creator account.' });
		if (String(buyer.user_cnic) === String(land.user_cnic)) {
			return res.status(409).json({ success: false, message: 'You already own this parcel.' });
		}
		const activeCases = await queryDatabase(
			"SELECT case_id FROM property_transfer_cases WHERE land_id = ? AND status IN ('admin_review', 'seller_review', 'seller_sign', 'buyer_sign', 'patwari_sign')",
			[landId]
		);
		if (activeCases.length) return res.status(409).json({ success: false, message: 'A purchase case for this parcel is already in progress.' });
		const pendingChanges = await queryDatabase(
			"SELECT request_id FROM land_change_requests WHERE land_id = ? AND status IN ('pending', 'processing')",
			[landId]
		);
		if (pendingChanges.length) return res.status(409).json({ success: false, message: 'A land update or decommission request is awaiting Patwari review.' });
		const legacyTransfers = await queryDatabase('SELECT transfer_id FROM transfer_requests WHERE land_id = ? AND status = 0', [landId]);
		if (legacyTransfers.length) return res.status(409).json({ success: false, message: 'A legacy transfer request is pending Super Admin review; resolve it before opening a signed case.' });

		const insert = await queryDatabase('INSERT INTO property_transfer_cases SET ?', {
			land_id: landId,
			seller_cnic: land.user_cnic,
			buyer_cnic: buyer.user_cnic,
			status: 'admin_review'
		});
		const agreement = {
			document_type: 'demo-property-transfer-agreement',
			legal_status: 'Prototype document only; not a government-issued deed or legally binding Inteqal.',
			case_id: Number(insert.insertId),
			created_at: new Date().toISOString(),
			property: {
				land_id: land.land_id,
				district: land.district,
				tehsil: land.tehsil,
				mauza: land.mauza,
				khatuni: land.khatuni,
				area_sq_ft: land.land_size,
				agreed_price_pkr: land.land_price,
				description: land.description || ''
			},
			seller: { username: sellers[0].username, cnic: sellers[0].user_cnic },
			buyer: { username: buyer.username, cnic: buyer.user_cnic },
			approval_sequence: ['Super Admin', 'Seller', 'Buyer', 'Patwari'],
			terms: 'All signatures in this prototype record acknowledgement of this demo document. Official registration, identity verification, taxes, and land-authority approvals are outside this application.'
		};
		const agreementJson = JSON.stringify(agreement);
		await queryDatabase(
			'UPDATE property_transfer_cases SET agreement_json = ?, agreement_hash = ? WHERE case_id = ?',
			[agreementJson, sha256(agreementJson), insert.insertId]
		);
		const landFiles = await queryDatabase('SELECT file_id FROM workflow_files WHERE land_id = ?', [landId]);
		for (const file of landFiles) {
			await queryDatabase('INSERT IGNORE INTO workflow_case_files SET ?', { case_id: insert.insertId, file_id: file.file_id });
		}
		await addWorkflowEvent('case', insert.insertId, buyer, 'purchase_request_submitted_for_admin_review', { land_id: landId });
		return res.status(201).json({
			success: true,
			caseId: insert.insertId,
			message: 'Request sent to Super Admin. The seller receives only an anonymous notice until approval.'
		});
	} catch (error) {
		console.error(`Failed to submit purchase case for ${landId}:`, error);
		return res.status(error.statusCode || 500).json({
			success: false,
			message: error.statusCode ? error.message : 'Could not submit the purchase request.'
		});
	}
});


router.post('/cancel_request', requireCitizen, async function (req, res) {
	const id = typeof req.body.id === 'string' ? req.body.id.trim() : '';
	if (!/^[A-Za-z0-9_-]+$/.test(id)) {
		return res.status(400).json({ success: false, message: 'A valid land ID must be provided.' });
	}

	try {
		const user = await getSessionUser(req);
		const result = await queryDatabase(
			'UPDATE buyer_requests SET status = 1 WHERE land_id = ? AND seller_cnic = ? AND status = 0',
			[id, user.user_cnic]
		);
		if (result.affectedRows === 0) {
			return res.status(404).json({ success: false, message: 'Pending request not found for this seller.' });
		}
		return res.status(200).json({ success: true });
	} catch (error) {
		console.error(`Failed to decline purchase request: ${error.message}`);
		return res.status(error.statusCode || 500).json({
			success: false,
			message: error.statusCode ? error.message : 'Could not decline the purchase request.'
		});
	}
});

router.post('/cancel_request_legacy', function (req, res) {
	return res.sendStatus(410);
});

router.post('/cancel_request_legacy', function (req, res) {
	let errors = [];
	if (!req.body.id) {
		errors.push('Asset ID must be provided');
	}
	if (errors.length > 0) {
		res.render('display', {
			errors: errors
		});
	}
	else {
		'use strict';

		const mysql = require('mysql');
		const LandId = req.body.id;


		console.log(LandId);
		const UserCnic = req.session.userid;

		const db = mysql.createConnection({
			host: 'localhost',
			user: 'root',
			password: '',
			database: 'test',
		});
		// connect to database
		db.connect((err) => {
			if (err) {
				console.log(err);
			}
			console.log('Connection done 5');
		});

		db.connect(function (err) {
			let sql = `SELECT * FROM buyer_requests WHERE land_id = '${LandId}'`;
			let query = db.query(sql, async (err, result) => {
				if (err) {
					console.log("Data Not Found");
				}
				const fetchedResult = result;
				// eslint-disable-next-line no-use-before-define
				await main(fetchedResult);
			});
		});


		async function main(fetchedResult) {
			try {

				// console.log(fetchedResult);

				db.connect(function (err) {
					const LandId = fetchedResult[0].land_id; // Assuming you have the LandId value
					let updateQuery = "UPDATE buyer_requests SET status = ? WHERE land_id = ? AND buyer_cnic = ?";
					let updateValues = [1, LandId, UserCnic]; // Update status value to 1 (or your desired value)

					db.query(updateQuery, updateValues, (err, result) => {
						if (err) {
							console.log(err);
						}
						console.log("Successfully updated the status in the buyer_requests table");

						// Send a success response
						res.status(200).json({ success: true });
					});
				});
			} catch (error) {
				console.error(`******** FAILED to run the application: ${error}`);
			}
		}
		// main();
	}
});

router.get('/logout', function (req, res) {
	req.session.destroy((error) => {
		if (error) {
			console.error(`Failed to end the user session: ${error.message}`);
			return res.status(500).send('Could not end the session.');
		}
		res.clearCookie('connect.sid');
		return res.redirect('/');
	});
});

// to use this router we export these routers from this file and then import that into app.js
// using --- const routes=require('./routes');  -- see line 110 in app.js file
module.exports = router;