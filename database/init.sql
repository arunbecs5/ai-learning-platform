CREATE TABLE departments(id SERIAL PRIMARY KEY, name TEXT UNIQUE NOT NULL);
CREATE TABLE employees(
 id SERIAL PRIMARY KEY, employee_code TEXT UNIQUE NOT NULL, first_name TEXT NOT NULL,
 last_name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, department_id INT REFERENCES departments(id),
 manager_id INT REFERENCES employees(id), designation TEXT NOT NULL,
 joined_on DATE NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE TABLE shifts(id SERIAL PRIMARY KEY, name TEXT NOT NULL, start_time TIME NOT NULL, end_time TIME NOT NULL, grace_minutes INT NOT NULL);
CREATE TABLE attendance(
 id BIGSERIAL PRIMARY KEY, employee_id INT REFERENCES employees(id), attendance_date DATE NOT NULL,
 punch_in TIMESTAMPTZ, punch_out TIMESTAMPTZ,
 status TEXT NOT NULL CHECK(status IN ('present','late','absent','leave','missing_punch')),
 late_minutes INT NOT NULL DEFAULT 0, UNIQUE(employee_id,attendance_date)
);
CREATE TABLE leave_types(id SERIAL PRIMARY KEY, name TEXT UNIQUE NOT NULL, annual_quota NUMERIC(5,1) NOT NULL);
CREATE TABLE leave_balances(employee_id INT REFERENCES employees(id), leave_type_id INT REFERENCES leave_types(id),
 entitled NUMERIC(5,1) NOT NULL, used NUMERIC(5,1) NOT NULL DEFAULT 0,
 PRIMARY KEY(employee_id,leave_type_id));
CREATE TABLE leave_applications(id BIGSERIAL PRIMARY KEY, employee_id INT REFERENCES employees(id),
 leave_type_id INT REFERENCES leave_types(id), start_date DATE NOT NULL, end_date DATE NOT NULL,
 days NUMERIC(5,1) NOT NULL, status TEXT NOT NULL, reason TEXT);
CREATE TABLE ai_usage(id BIGSERIAL PRIMARY KEY, user_email TEXT, agent_name TEXT, provider TEXT, model TEXT,
 input_tokens INT DEFAULT 0, output_tokens INT DEFAULT 0, total_tokens INT DEFAULT 0,
 estimated_cost NUMERIC(12,6) DEFAULT 0, latency_ms INT DEFAULT 0, status TEXT DEFAULT 'success',
 created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE agent_configs(id SERIAL PRIMARY KEY, name TEXT UNIQUE NOT NULL, description TEXT NOT NULL,
 system_prompt TEXT NOT NULL, enabled BOOLEAN DEFAULT TRUE);
CREATE TABLE audit_events(id BIGSERIAL PRIMARY KEY, actor_email TEXT, action TEXT NOT NULL,
 resource_type TEXT, resource_id TEXT, details JSONB DEFAULT '{}', created_at TIMESTAMPTZ DEFAULT now());

INSERT INTO departments(name) VALUES ('Engineering'),('Human Resources'),('Finance'),('Sales'),('Operations'),('Support'),('Product'),('Marketing');
INSERT INTO shifts(name,start_time,end_time,grace_minutes) VALUES ('General','09:00','18:00',10),('Early','08:00','17:00',10),('Late','11:00','20:00',10);
INSERT INTO leave_types(name,annual_quota) VALUES ('Casual Leave',12),('Sick Leave',10),('Earned Leave',15);
INSERT INTO agent_configs(name,description,system_prompt) VALUES
('HR Assistant','General HR help','Answer employee HR questions with approved sources.'),
('Attendance Agent','Attendance analytics','Use authorized attendance tools; never invent records.'),
('Leave Agent','Leave balances and policy','Use leave tools and policy retrieval.'),
('Project Agent','GitLab and Redmine helper','Use configured MCP tools and respect source permissions.'),
('HR Analytics Agent','Aggregate HR insights','Prefer aggregate statistics and protect employee privacy.');
