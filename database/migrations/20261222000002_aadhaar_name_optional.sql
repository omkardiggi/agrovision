-- Any well-formed Aadhaar number can be linked; only numbers in the demo list come with a name and address.
alter table auth.aadhaar_links alter column name drop not null;
