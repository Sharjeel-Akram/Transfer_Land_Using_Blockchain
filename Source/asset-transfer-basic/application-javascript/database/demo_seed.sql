USE `test`;

INSERT IGNORE INTO `user` (`user_cnic`, `username`, `password`, `private_key`)
VALUES ('1111111111111', 'Demo Land Owner', '', 'demo-seed-owner-no-login');

INSERT IGNORE INTO `land_record`
    (`land_id`, `user_cnic`, `district`, `tehsil`, `mauza`, `khatuni`, `land_size`, `land_price`)
VALUES
    ('land1', '1111111111111', 'Kohat', 'Demo Tehsil', 'Demo Mauza 1', 'DEMO-K1', '200000', '800000'),
    ('land2', '1111111111111', 'Harapa', 'Demo Tehsil', 'Demo Mauza 2', 'DEMO-K2', '400000', '1000000'),
    ('land3', '1111111111111', 'Multan', 'Demo Tehsil', 'Demo Mauza 3', 'DEMO-K3', '320000', '700000'),
    ('land4', '1111111111111', 'Hyderabad', 'Demo Tehsil', 'Demo Mauza 4', 'DEMO-K4', '630000', '1200000'),
    ('land5', '1111111111111', 'Sahiwal', 'Demo Tehsil', 'Demo Mauza 5', 'DEMO-K5', '357500', '1100000'),
    ('land6', '1111111111111', 'Kohat', 'Demo Tehsil', 'Demo Mauza 6', 'DEMO-K6', '412500', '780000');
