# Jenkins for practice inside your own machine: no login and one sample job.
FROM jenkins/jenkins:lts-slim
ENV JAVA_OPTS="-Djenkins.install.runSetupWizard=false -Xmx512m"
COPY job.xml /usr/share/jenkins/ref/jobs/demo/config.xml
COPY start.groovy /usr/share/jenkins/ref/init.groovy.d/start.groovy
