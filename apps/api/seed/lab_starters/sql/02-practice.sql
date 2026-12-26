-- Average salary per department, highest first.
SELECT d.name, COUNT(*) AS people, AVG(e.salary) AS average_salary
FROM employees e
JOIN departments d ON d.id = e.department_id
GROUP BY d.name
ORDER BY average_salary DESC;

-- Try next: who earns more than the average of their own department?
