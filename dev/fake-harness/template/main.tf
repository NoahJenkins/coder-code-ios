# harness-test: a workspace whose agent runs in a separate Docker container
# (started by ../setup.sh), not in a resource that Terraform creates.
#
# Terraform runs inside the coder-code-dev server container (built-in
# provisioner). On start it writes the agent token to the server home volume,
# at /home/coder/harness-test/<workspace name>/agent-token (mode 600). The
# agent container mounts that volume read-only, reads the token, and runs
# `coder agent`. On stop the token file is removed.
terraform {
  required_providers {
    coder = {
      source = "coder/coder"
    }
  }
}

data "coder_provisioner" "me" {}
data "coder_workspace" "me" {}

locals {
  token_dir = "/home/coder/harness-test/${data.coder_workspace.me.name}"
}

resource "coder_agent" "main" {
  os   = "linux"
  arch = data.coder_provisioner.me.arch
  dir  = "/home/coder/project"
}

resource "terraform_data" "agent_token" {
  count            = data.coder_workspace.me.start_count
  triggers_replace = [coder_agent.main.token]
  input            = { dir = local.token_dir }

  provisioner "local-exec" {
    command = "set -e; umask 077; mkdir -p \"$DIR\"; printf '%s' \"$TOKEN\" > \"$DIR/agent-token.tmp\"; mv \"$DIR/agent-token.tmp\" \"$DIR/agent-token\""
    environment = {
      DIR   = local.token_dir
      TOKEN = coder_agent.main.token
    }
  }

  provisioner "local-exec" {
    when    = destroy
    command = "rm -f \"${self.input.dir}/agent-token\""
  }
}
