-- Die Rolle des Agenten, wie sie das Handbuch von 0.2.1 von Hand anlegen ließ.
CREATE ROLE wissen_agent LOGIN PASSWORD :'agent_passwort';
GRANT USAGE ON SCHEMA wissen TO wissen_agent;
GRANT SELECT, INSERT, UPDATE ON wissen.idee TO wissen_agent;
GRANT SELECT ON wissen._migration TO wissen_agent;
